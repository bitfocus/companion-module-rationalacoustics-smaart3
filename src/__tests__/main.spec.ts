import { setTimeout as sleep } from 'node:timers/promises'
import { InstanceStatus } from '@companion-module/base'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SmaartInstance from '../main.js'
import type { ModuleConfig, ModuleSecrets } from '../config.js'
import type { ConnectionTiming } from '../connection.js'
import { keypressRequest } from '../requests.js'
import { defaultResponder, FakeSmaart } from './fakeSmaart.js'
import { createContext } from './hostContext.js'

const TIMING: ConnectionTiming = {
	messageInterval: 1,
	keepAliveInterval: 60_000,
	reconnectInterval: 40,
	replyTimeout: 200,
}

const LOGIN = { sequenceNumber: 1, action: 'get' }

let fake: FakeSmaart
const instances: SmaartInstance[] = []

beforeEach(async () => {
	fake = await FakeSmaart.start()
})

afterEach(async () => {
	for (const instance of instances.splice(0)) await instance.destroy()
	await fake.close()
})

function createInstance() {
	const context = createContext()
	const instance = new SmaartInstance(context)
	instance.timing = TIMING
	instance.generatorPollInterval = 60_000
	const log = vi.spyOn(instance, 'log').mockImplementation(() => {})
	instances.push(instance)
	return { instance, context, log }
}

function config(overrides: Record<string, unknown> = {}): ModuleConfig {
	return { host: '127.0.0.1', port: fake.port, ...overrides }
}

/** Waits for the reply to the login request */
async function started(secrets: ModuleSecrets | undefined = undefined) {
	const created = createInstance()
	await created.instance.init(config(), false, secrets)
	await vi.waitFor(() => expect(created.log).toHaveBeenCalledWith('debug', expect.stringContaining('Message received')))
	return created
}

describe('connecting', () => {
	it('logs in with the password from the secrets', async () => {
		fake.password = 'secret'
		const { context } = await started({ password: 'secret' })
		await vi.waitFor(() => expect(fake.requests[0]).toHaveLength(2))
		expect(fake.requests[0][1]).toMatchObject({ action: 'set', properties: [{ password: 'secret' }] })
		expect(context.updateStatus).toHaveBeenLastCalledWith(InstanceStatus.Ok, null)
	})

	it('connects without a password when the secrets have none', async () => {
		const { context } = await started(undefined)
		expect(fake.requests[0]).toEqual([LOGIN])
		expect(context.updateStatus).toHaveBeenLastCalledWith(InstanceStatus.Ok, null)
	})

	it.each([
		['no host', { host: '  ' }, 'No host'],
		['a port saved as text', { port: '26000' }, 'Invalid port 26000'],
		['a port TCP cannot use', { port: 70000 }, 'Invalid port 70000'],
		// init used to throw from the WebSocket constructor for this
		['a host the URL parser rejects', { host: 'my host' }, 'Invalid host my host'],
		// This one connected to smaart, on port 80
		['a host that parses as a path', { host: 'smaart/api' }, 'Invalid host smaart/api'],
	])('reports a config with %s as bad, and does not connect', async (_what, overrides, message) => {
		const { instance, context } = createInstance()
		await instance.init(config(overrides), false, undefined)
		expect(context.updateStatus).toHaveBeenLastCalledWith(InstanceStatus.BadConfig, message)
		await expect(instance.send(keypressRequest('H'))).rejects.toThrow('Not connected to Smaart')
		await sleep(50)
		expect(fake.sockets).toHaveLength(0)
	})
})

describe('changing the config', () => {
	it('leaves only the new connection, with no reconnect from the old one', async () => {
		// Before the TypeScript conversion, the old socket's late close event was taken for the new socket's. It set
		// the status to Disconnected and scheduled a reconnect, which closed the new socket, whose close scheduled
		// another, every 10 seconds from the first config change on
		const { instance, context, log } = await started()
		context.updateStatus.mockClear()
		await instance.configUpdated(config(), undefined)
		await vi.waitFor(() => expect(fake.requests[1]).toEqual([LOGIN]))
		await sleep(TIMING.reconnectInterval * 4)
		expect(fake.sockets).toHaveLength(2)
		expect(fake.openSockets).toHaveLength(1)
		expect(context.updateStatus.mock.calls).toEqual([
			[InstanceStatus.Connecting, null],
			[InstanceStatus.Ok, null],
		])
		// The old connection is destroyed, so its status no longer reaches the instance. Its socket's close must not
		// schedule a reconnect either: that would throw from a timer, which ends the module's process
		expect(log).not.toHaveBeenCalledWith('info', expect.stringMatching(/^Attempting to reconnect/))
	})

	it('connects to the new port', async () => {
		const { instance } = await started()
		const other = await FakeSmaart.start()
		try {
			await instance.configUpdated(config({ port: other.port }), undefined)
			await vi.waitFor(() => expect(other.requests[0]).toEqual([LOGIN]))
			await vi.waitFor(() => expect(fake.openSockets).toHaveLength(0))
		} finally {
			await instance.destroy()
			await other.close()
		}
	})
})

describe('adjusting the generator level', () => {
	/** Answers a read of the generator with its gain, and keeps the gain each set asks for */
	function generatorAt(gain: number, active = true) {
		const state = { gain, active }
		fake.respond = (request, smaart) => {
			if (request.action === 'get' && request.target === 'signalGenerator') {
				return {
					sequenceNumber: request.sequenceNumber,
					response: { active: state.active, gain: state.gain, type: 'Pink' },
				}
			}
			const set = request.properties?.[0] as { gain?: number; active?: boolean } | undefined
			if (set?.gain !== undefined) state.gain = set.gain
			if (set?.active !== undefined) state.active = set.active
			return defaultResponder(request, smaart)
		}
		return state
	}

	it('reads the level, then sets it a step from there', async () => {
		const state = generatorAt(-12)
		const { instance } = await started()
		await instance.adjustGeneratorLevel(1)
		await vi.waitFor(() => expect(state.gain).toBe(-11))
		expect(fake.requests[0].slice(1).map(({ action, target, properties }) => ({ action, target, properties }))).toEqual(
			[
				{ action: 'get', target: 'signalGenerator', properties: undefined },
				{ action: 'set', target: 'signalGenerator', properties: [{ gain: -11 }] },
			],
		)
	})

	it('counts every press when pressed quickly', async () => {
		const state = generatorAt(-12)
		const { instance } = await started()
		await Promise.all([
			instance.adjustGeneratorLevel(-1),
			instance.adjustGeneratorLevel(-1),
			instance.adjustGeneratorLevel(-1),
		])
		await vi.waitFor(() => expect(state.gain).toBe(-15))
	})

	it('sets nothing when Smaart does not reply with the level', async () => {
		fake.respond = (request, smaart) =>
			request.target === 'signalGenerator'
				? { sequenceNumber: request.sequenceNumber, response: {} }
				: defaultResponder(request, smaart)
		const { instance } = await started()
		await expect(instance.adjustGeneratorLevel(1)).rejects.toThrow("Smaart's reply has no generator level")
		expect(fake.requests[0].filter((request) => request.action === 'set')).toEqual([])
	})

	it('fails when Smaart does not reply in time', async () => {
		fake.respond = (request, smaart) =>
			request.target === 'signalGenerator' ? undefined : defaultResponder(request, smaart)
		const { instance } = await started()
		await expect(instance.adjustGeneratorLevel(1)).rejects.toThrow('No reply from Smaart')
	})

	it('publishes the new level once set', async () => {
		generatorAt(-12)
		const { instance, context } = await started()
		await instance.adjustGeneratorLevel(-1)
		expect(context.setVariableValues).toHaveBeenLastCalledWith({ generator_level: -13, generator_active: true })
	})

	it("polls the generator's state into its variables, and clears them once disconnected", async () => {
		generatorAt(-20)
		const { instance, context } = createInstance()
		instance.generatorPollInterval = 20
		await instance.init(config(), false, undefined)
		await vi.waitFor(() =>
			expect(context.setVariableValues).toHaveBeenCalledWith({ generator_level: -20, generator_active: true }),
		)
		await instance.destroy()
		expect(context.setVariableValues).toHaveBeenLastCalledWith({
			generator_level: undefined,
			generator_active: undefined,
		})
	})

	it('fails when not connected', async () => {
		const { instance } = createInstance()
		await instance.init(config({ host: '' }), false, undefined)
		await expect(instance.adjustGeneratorLevel(1)).rejects.toThrow('Not connected to Smaart')
		await expect(instance.toggleGenerator()).rejects.toThrow('Not connected to Smaart')
	})

	it.each([true, false])('toggles the generator from its state in Smaart, running: %s', async (active) => {
		const state = generatorAt(-12, active)
		const { instance, context } = await started()
		await instance.toggleGenerator()
		await vi.waitFor(() => expect(state.active).toBe(!active))
		expect(instance.generatorActive).toBe(!active)
		expect(context.checkFeedbacks).toHaveBeenLastCalledWith(['generatorActive'])
	})

	it('follows the generator started in Smaart, for the feedback', async () => {
		const state = generatorAt(-12, false)
		const { instance, context } = createInstance()
		instance.generatorPollInterval = 20
		await instance.init(config(), false, undefined)
		await vi.waitFor(() => expect(instance.generatorActive).toBe(false))
		context.checkFeedbacks.mockClear()
		state.active = true
		await vi.waitFor(() => expect(instance.generatorActive).toBe(true))
		expect(context.checkFeedbacks.mock.calls).toEqual([[['generatorActive']]])
	})
})

describe('sending', () => {
	it('sends requests on the connection', async () => {
		const { instance } = await started()
		await instance.send(keypressRequest('H'))
		await vi.waitFor(() =>
			expect(fake.requests[0][1]).toEqual({
				action: 'issueCommand',
				properties: [{ keypress: 'H' }],
				sequenceNumber: 3,
			}),
		)
	})
})

it('closes the connection when destroyed, and does not reconnect', async () => {
	const { instance } = await started()
	await instance.destroy()
	await vi.waitFor(() => expect(fake.openSockets).toHaveLength(0))
	await sleep(TIMING.reconnectInterval * 4)
	expect(fake.sockets).toHaveLength(1)
	await expect(instance.send(keypressRequest('H'))).rejects.toThrow('Not connected to Smaart')
})
