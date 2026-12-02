import { InstanceBase, InstanceStatus, type SomeCompanionConfigField } from '@companion-module/base'
import { GetConfigFields, loginPassword, validPort, type ModuleConfig, type ModuleSecrets } from './config.js'
import { UpgradeScripts } from './upgrades.js'
import PQueue from 'p-queue'
import { adjustedGeneratorLevel, UpdateActions, type ActionSchema } from './actions.js'
import { UpdatePresets } from './presets.js'
import { FeedbackId, UpdateFeedbacks, type FeedbackSchema } from './feedbacks.js'
import { SmaartConnection, validHost, type ConnectionTiming } from './connection.js'
import { generatorLevelRequest, generatorStateRequest, generatorStatusRequest, type SmaartRequest } from './requests.js'
import { GeneratorStatusSchema } from './schemas.js'

export type ModuleTypes = {
	config: ModuleConfig
	secrets: ModuleSecrets
	actions: ActionSchema
	feedbacks: FeedbackSchema
	variables: GeneratorVariables
}

/** Variable ids. They are what users type in button text, so they must never change */
export type GeneratorVariables = {
	/** In dB FS. Undefined while not known */
	generator_level: number | undefined
	generator_active: boolean | undefined
}

/** How often the generator's state is read from Smaart, for its variables */
export const GENERATOR_POLL_INTERVAL = 1000

export { UpgradeScripts }

export default class SmaartInstance extends InstanceBase<ModuleTypes> {
	config!: ModuleConfig // Setup in init()
	/** Overrides the connection's timing. Tests shorten it */
	timing: Partial<ConnectionTiming> | undefined
	/** Tests lengthen it, so polls don't land among the requests they check */
	generatorPollInterval = GENERATOR_POLL_INTERVAL
	#connection: SmaartConnection | undefined
	/** Whether the generator is running, as last read from Smaart. Undefined while not known */
	generatorActive: boolean | undefined
	/**
	 * One generator change at a time. Each reads the generator's state before changing it, so two quick presses would
	 * otherwise both read the same state
	 */
	readonly #generatorChanges = new PQueue({ concurrency: 1 })
	#pollTimer: NodeJS.Timeout | undefined
	#polling = false

	async init(config: ModuleConfig, _isFirstInit: boolean, secrets: ModuleSecrets | undefined): Promise<void> {
		UpdateActions(this)
		UpdateFeedbacks(this)
		UpdatePresets(this)
		this.setVariableDefinitions({
			generator_level: { name: 'Signal generator level (dB FS)' },
			generator_active: { name: 'Signal generator running' },
		})
		this.#publishGenerator(undefined)
		await this.configUpdated(config, secrets)
	}

	async configUpdated(config: ModuleConfig, secrets: ModuleSecrets | undefined): Promise<void> {
		this.config = config
		this.#close()
		this.#open(loginPassword(secrets))
	}

	// When module gets deleted
	async destroy(): Promise<void> {
		this.log('debug', `destroy. ID: ${this.id}`)
		this.#close()
	}

	getConfigFields(): SomeCompanionConfigField[] {
		return GetConfigFields()
	}

	/**
	 * Queues a request for Smaart
	 * @param signal an action's context.signal, so a request the user no longer wants is dropped before it is sent
	 * @throws if not connected, or the request is not sent
	 */
	async send(request: SmaartRequest, signal?: AbortSignal): Promise<void> {
		if (this.#connection === undefined) throw new Error('Not connected to Smaart')
		await this.#connection.send(request, signal)
	}

	/**
	 * Reads the generator's level from Smaart and sets it a step higher or lower, within the generator's range
	 * @param step in dB, negative to lower the level
	 * @throws if not connected, or Smaart doesn't reply with the level
	 */
	async adjustGeneratorLevel(step: number, signal?: AbortSignal): Promise<void> {
		await this.#generatorChanges.add(async () => {
			const { connection, status } = await this.#readGenerator(signal)
			const level = adjustedGeneratorLevel(status.gain, step)
			await connection.send(generatorLevelRequest(level), signal)
			this.#publishGenerator({ ...status, gain: level })
		})
	}

	/**
	 * Reads whether the generator is running from Smaart, and starts or stops it
	 * @throws if not connected, or Smaart doesn't reply with the generator's state
	 */
	async toggleGenerator(signal?: AbortSignal): Promise<void> {
		await this.#generatorChanges.add(async () => {
			const { connection, status } = await this.#readGenerator(signal)
			if (status.active === undefined) throw new Error("Smaart's reply does not say whether the generator is running")
			const active = !status.active
			await connection.send(generatorStateRequest(active), signal)
			this.#publishGenerator({ ...status, active })
		})
	}

	async #readGenerator(signal?: AbortSignal) {
		const connection = this.#connection
		if (connection === undefined) throw new Error('Not connected to Smaart')
		const reply = GeneratorStatusSchema.safeParse(await connection.request(generatorStatusRequest(), signal))
		if (!reply.success) throw new Error("Smaart's reply has no generator level")
		return { connection, status: reply.data }
	}

	#open(password: string): void {
		const host = typeof this.config.host === 'string' ? this.config.host.trim() : ''
		const port = validPort(this.config.port)
		if (host === '') {
			this.updateStatus(InstanceStatus.BadConfig, 'No host')
			return
		}
		if (port === undefined) {
			this.updateStatus(InstanceStatus.BadConfig, `Invalid port ${String(this.config.port)}`)
			return
		}
		if (!validHost(host, port)) {
			this.updateStatus(InstanceStatus.BadConfig, `Invalid host ${host}`)
			return
		}
		const connection = new SmaartConnection({
			host,
			port,
			password,
			log: (level, message) => this.log(level, message),
			timing: this.timing,
		})
		connection.on('status', (status, message) => this.updateStatus(status, message))
		this.#connection = connection
		connection.connect()
		this.#pollTimer = setInterval(() => void this.#pollGenerator(connection), this.generatorPollInterval)
	}

	#close(): void {
		clearInterval(this.#pollTimer)
		this.#pollTimer = undefined
		this.#connection?.destroy()
		this.#connection = undefined
		this.#publishGenerator(undefined)
	}

	/** Reads the generator's state for its variables. Skipped while the last read is still waiting for its reply */
	async #pollGenerator(connection: SmaartConnection): Promise<void> {
		if (this.#polling) return
		this.#polling = true
		try {
			const reply = GeneratorStatusSchema.safeParse(await connection.request(generatorStatusRequest()))
			if (connection === this.#connection) this.#publishGenerator(reply.success ? reply.data : undefined)
		} catch {
			// Not connected, or no reply. The connection reports that in its status
			if (connection === this.#connection) this.#publishGenerator(undefined)
		} finally {
			this.#polling = false
		}
	}

	#publishGenerator(status: { gain: number; active?: boolean | undefined } | undefined): void {
		this.setVariableValues({ generator_level: status?.gain, generator_active: status?.active })
		if (this.generatorActive !== status?.active) {
			this.generatorActive = status?.active
			this.checkFeedbacks(FeedbackId.GeneratorActive)
		}
	}
}
