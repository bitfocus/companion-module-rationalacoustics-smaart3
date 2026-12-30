import {
	combineRgb,
	type CompanionPresetDefinitions,
	type CompanionPresetSection,
	type CompanionSimplePresetDefinition,
	type SomePresetActionEntry,
} from '@companion-module/base'
import type SmaartInstance from './main.js'
import type { ModuleTypes } from './main.js'
import { ActionId } from './actions.js'
import { FeedbackId } from './feedbacks.js'
import {
	ARROW_DIRECTIONS,
	BARS,
	LOCKED_CURSOR_DIRECTIONS,
	TRACE_OFFSET_DIRECTIONS,
	VIEW_PRESETS,
	Z_ORDER_DIRECTIONS,
	ZOOM_DIRECTIONS,
	ZOOM_PRESETS,
} from './choices.js'

type PresetAction = SomePresetActionEntry<ModuleTypes>
type Preset = CompanionSimplePresetDefinition<ModuleTypes>

const WHITE = combineRgb(255, 255, 255)

/** Background colour per section, so each kind of button is recognisable on a surface */
const COLORS = {
	measurement: combineRgb(0, 90, 160),
	generatorLevel: combineRgb(0, 90, 50),
	views: combineRgb(90, 40, 140),
	zoom: combineRgb(50, 50, 50),
	traces: combineRgb(180, 100, 0),
	cursor: combineRgb(0, 120, 130),
	display: combineRgb(70, 70, 110),
	navigation: combineRgb(40, 40, 40),
}

/** A one-press button running a single action */
function button(name: string, text: string, bgcolor: number, action: PresetAction, color = WHITE): Preset {
	return {
		type: 'simple',
		name,
		style: { text, size: 'auto', color, bgcolor },
		steps: [{ down: [action], up: [] }],
		feedbacks: [],
	}
}

/** Preset ids are kept stable so users find a preset where they left it */
export function UpdatePresets(self: SmaartInstance): void {
	const presets: CompanionPresetDefinitions<ModuleTypes> = {}
	const sections: CompanionPresetSection<ModuleTypes>[] = []

	function section(id: string, name: string, entries: Record<string, Preset>, description?: string): void {
		for (const [presetId, preset] of Object.entries(entries)) presets[presetId] = preset
		sections.push({
			id,
			name,
			...(description === undefined ? {} : { description }),
			definitions: Object.keys(entries),
		})
	}

	section('measurement', 'Measurement', {
		resetAverages: button('Reset Average', 'RESET\\nAVG', COLORS.measurement, {
			actionId: ActionId.ResetAverages,
			options: {},
		}),
		startTracking: button('Start delay tracking', 'TRACK\\nON', COLORS.measurement, {
			actionId: ActionId.StartTrackingAll,
			options: {},
		}),
		stopTracking: button('Stop delay tracking', 'TRACK\\nOFF', COLORS.measurement, {
			actionId: ActionId.StopTrackingAll,
			options: {},
		}),
		captureTrace: button('Capture current trace', 'CAPTURE', COLORS.measurement, {
			actionId: ActionId.CaptureTrace,
			options: { traceName: 'Trace' },
		}),
		startMeasurements: button('Start measurements by tab name', 'START\\nTAB', COLORS.measurement, {
			actionId: ActionId.StartAllMeasurements,
			options: { tabName: 'Tab 1' },
		}),
		selectTab: button('Select tab by name', 'SELECT\\nTAB', COLORS.measurement, {
			actionId: ActionId.SelectTabByName,
			options: { tabName: 'Tab 1' },
		}),
	})

	/** The generator's level, from its variable */
	const level = `$(${self.label}:generator_level) dB`
	const generator: Record<string, Preset> = {
		// Reads the generator's state before toggling, and shows it, so it follows the generator started or stopped in Smaart
		toggleGenerator: {
			type: 'simple',
			name: 'Toggle signal generator',
			keywords: ['generator', 'toggle', 'noise'],
			style: { text: `GEN OFF\\n${level}`, size: 'auto', color: WHITE, bgcolor: combineRgb(0, 0, 0) },
			steps: [{ down: [{ actionId: ActionId.SignalGenerator, options: { state: 'toggle' } }], up: [] }],
			feedbacks: [
				{
					feedbackId: FeedbackId.GeneratorActive,
					options: {},
					style: { text: `GEN ON\\n${level}`, bgcolor: combineRgb(255, 0, 0) },
				},
			],
		},
	}
	for (const step of [1, -1]) {
		const text = step > 0 ? `+${step}` : `${step}`
		generator[step > 0 ? 'generatorLevelUp' : 'generatorLevelDown'] = button(
			`Generator level ${text} dB`,
			`GEN\\n${text} dB`,
			COLORS.generatorLevel,
			{ actionId: ActionId.SetGeneratorLevel, options: { level: step, relative: true } },
		)
	}
	section('generator', 'Signal Generator', generator)

	const views: Record<string, Preset> = {}
	for (const view of VIEW_PRESETS) {
		views[`view${view.id}`] = button(`Select view: ${view.label}`, view.label.toUpperCase(), COLORS.views, {
			actionId: ActionId.SelectViewPreset,
			options: { viewPreset: view.id },
		})
	}
	section('views', 'Views', views)

	const zoom: Record<string, Preset> = {}
	const zoomAxes = [
		{ id: 'X', actionId: ActionId.ZoomX },
		{ id: 'Y', actionId: ActionId.ZoomY },
		{ id: 'XY', actionId: ActionId.ZoomXY },
	] as const
	for (const axis of zoomAxes) {
		for (const direction of ZOOM_DIRECTIONS) {
			zoom[`zoom${axis.id}${direction.label}`] = button(
				`Zoom ${axis.id} ${direction.label.toLowerCase()}`,
				`ZOOM ${axis.id}\\n${direction.id}`,
				COLORS.zoom,
				{ actionId: axis.actionId, options: { selectedDirection: direction.id } },
			)
		}
	}
	for (const preset of ZOOM_PRESETS) {
		zoom[`zoomPreset${preset.id}`] = button(
			`Set zoom preset: ${preset.label}`,
			preset.label.toUpperCase(),
			COLORS.zoom,
			{
				actionId: ActionId.SetZoomPreset,
				options: { zoomPreset: preset.id },
			},
		)
	}
	section('zoom', 'Zoom', zoom)

	const traces: Record<string, Preset> = {
		hideTrace: button('Hide trace', 'HIDE\\nTRACE', COLORS.traces, { actionId: ActionId.HideTrace, options: {} }),
		hideAllTraces: button('Hide all traces', 'HIDE\\nALL', COLORS.traces, {
			actionId: ActionId.HideAllTraces,
			options: {},
		}),
		peakHold: button('Toggle peak hold', 'PEAK\\nHOLD', COLORS.traces, {
			actionId: ActionId.TogglePeakHold,
			options: {},
		}),
	}
	for (const direction of Z_ORDER_DIRECTIONS) {
		traces[`zOrder${direction.label}`] = button(
			`Cycle Z order ${direction.label.toLowerCase()}`,
			`Z ORDER\\n${direction.label.toUpperCase()}`,
			COLORS.traces,
			{ actionId: ActionId.CycleZOrder, options: { selectedDirection: direction.id } },
		)
	}
	for (const direction of TRACE_OFFSET_DIRECTIONS) {
		traces[`traceOffset${direction.label}`] = button(
			`Trace Y offset ${direction.label.toLowerCase()}`,
			`Y OFFSET\\n${direction.id === 'up' ? '▲' : '▼'}`,
			COLORS.traces,
			{ actionId: ActionId.MoveFrontTrace, options: { selectedDirection: direction.id } },
		)
	}
	traces.clearTraceOffset = button('Clear top trace Y offset', 'CLEAR\\nOFFSET', COLORS.traces, {
		actionId: ActionId.ClearTraceOffset,
		options: {},
	})
	traces.clearAllTraceOffsets = button('Clear all Y offsets', 'CLEAR ALL\\nOFFSETS', COLORS.traces, {
		actionId: ActionId.ClearAllTraceOffset,
		options: {},
	})
	section('traces', 'Traces', traces)

	const cursor: Record<string, Preset> = {
		lockCursor: button('Lock cursor to peak', 'LOCK\\nPEAK', COLORS.cursor, {
			actionId: ActionId.LockCursorToPeak,
			options: {},
		}),
		clearCursor: button('Clear locked cursor', 'CLEAR\\nCURSOR', COLORS.cursor, {
			actionId: ActionId.ClearLockedCursor,
			options: {},
		}),
	}
	for (const direction of LOCKED_CURSOR_DIRECTIONS) {
		cursor[`moveCursor${direction.label}`] = button(
			`Move locked cursor ${direction.label.toLowerCase()}`,
			`CURSOR\\n${direction.id === 'left' ? '◀' : '▶'}`,
			COLORS.cursor,
			{ actionId: ActionId.MoveLockedCursor, options: { selectedDirection: direction.id } },
		)
	}
	section('cursor', 'Cursor', cursor)

	const display: Record<string, Preset> = {
		inputMeters: button('Toggle input meters', 'INPUT\\nMETERS', COLORS.display, {
			actionId: ActionId.ToggleInputMeters,
			options: {},
		}),
		inputMeterOrientation: button('Toggle input meter orientation', 'METERS\\nORIENT', COLORS.display, {
			actionId: ActionId.ToggleInputMeterOrientation,
			options: {},
		}),
		splMeters: button('Toggle SPL meters', 'SPL\\nMETERS', COLORS.display, {
			actionId: ActionId.ToggleMeters,
			options: {},
		}),
		splHistory: button('Toggle SPL history', 'SPL\\nHISTORY', COLORS.display, {
			actionId: ActionId.ToggleSPLHistory,
			options: {},
		}),
		cyclePlot: button('Cycle preferred plot', 'CYCLE\\nPLOT', COLORS.display, {
			actionId: ActionId.CyclePlot,
			options: {},
		}),
	}
	for (const bar of BARS) {
		display[`bar${bar.label}`] = button(
			`Toggle ${bar.label.toLowerCase()} bar`,
			`${bar.label.toUpperCase()}\\nBAR`,
			COLORS.display,
			{
				actionId: ActionId.ToggleBar,
				options: { selectedBar: bar.id },
			},
		)
	}
	section('display', 'Display', display)

	const arrows = { up: '▲', down: '▼', left: '◀', right: '▶' } as const
	const navigation: Record<string, Preset> = {}
	for (const direction of ARROW_DIRECTIONS) {
		navigation[`arrow${direction.label}`] = button(
			`Arrow key ${direction.label.toLowerCase()}`,
			arrows[direction.id],
			COLORS.navigation,
			{ actionId: ActionId.ArrowKeys, options: { selectedDirection: direction.id } },
		)
	}
	section('navigation', 'Navigation', navigation, 'Smaart must have focus for arrow keys')

	self.setPresetDefinitions(sections, presets)
}
