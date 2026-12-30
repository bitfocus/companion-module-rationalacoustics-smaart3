import { describe, expect, it, vi } from 'vitest'
import type { CompanionPresetDefinitions, CompanionPresetSection } from '@companion-module/base'
import type SmaartInstance from '../main.js'
import type { ModuleTypes } from '../main.js'
import { UpdatePresets } from '../presets.js'
import { actionDefinitions, fakeInstance } from './fixtures.js'

function presetDefinitions() {
	const setPresetDefinitions =
		vi.fn<(sections: CompanionPresetSection<ModuleTypes>[], presets: CompanionPresetDefinitions<ModuleTypes>) => void>()
	UpdatePresets({ label: 'smaart', setPresetDefinitions } as unknown as SmaartInstance)
	const [sections, presets] = setPresetDefinitions.mock.calls[0]
	return { sections, presets }
}

describe('presets', () => {
	it('lists every preset in a section, and every section entry exists', () => {
		const { sections, presets } = presetDefinitions()
		const listed = sections.flatMap((section) => section.definitions as string[])
		expect(new Set(listed).size).toBe(listed.length)
		expect(listed.sort()).toEqual(Object.keys(presets).sort())
	})

	it("toggles the generator, showing whether it runs from the generator's state", () => {
		const { presets } = presetDefinitions()
		const toggle = presets.toggleGenerator
		if (toggle?.type !== 'simple') throw new Error('Expected a simple preset')
		expect(toggle.steps.map((step) => step.down.map((action) => action.actionId))).toEqual([['signalGenerator']])
		expect(toggle.steps[0].down[0]).toMatchObject({ options: { state: 'toggle' } })
		expect(toggle.feedbacks).toEqual([expect.objectContaining({ feedbackId: 'generatorActive' })])
	})

	it("shows the generator's level on the toggle, running or not", () => {
		const toggle = presetDefinitions().presets.toggleGenerator
		if (toggle?.type !== 'simple') throw new Error('Expected a simple preset')
		expect(toggle.style.text).toBe('GEN OFF\\n$(smaart:generator_level) dB')
		expect(toggle.feedbacks[0]).toMatchObject({ style: { text: 'GEN ON\\n$(smaart:generator_level) dB' } })
	})

	it('only uses defined actions', () => {
		const { presets } = presetDefinitions()
		const defined = Object.keys(actionDefinitions(fakeInstance()))
		for (const preset of Object.values(presets)) {
			if (preset?.type !== 'simple') throw new Error('Expected simple presets only')
			for (const step of preset.steps) {
				for (const action of step.down) expect(defined).toContain(action.actionId)
			}
		}
	})
})
