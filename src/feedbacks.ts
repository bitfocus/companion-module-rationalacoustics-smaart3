import { combineRgb, type CompanionFeedbackDefinitions } from '@companion-module/base'
import type SmaartInstance from './main.js'

/** Feedback ids. They are saved against every button using the feedback, so they must never change */
export enum FeedbackId {
	GeneratorActive = 'generatorActive',
}

export type FeedbackSchema = {
	[FeedbackId.GeneratorActive]: { type: 'boolean'; options: Record<string, never> }
}

export function UpdateFeedbacks(self: SmaartInstance): void {
	const feedbacks: CompanionFeedbackDefinitions<FeedbackSchema> = {
		[FeedbackId.GeneratorActive]: {
			type: 'boolean',
			name: 'Signal generator running',
			description: "Follows the generator's state in Smaart, read every second",
			options: [],
			defaultStyle: { bgcolor: combineRgb(255, 0, 0), color: combineRgb(255, 255, 255) },
			callback: () => self.generatorActive === true,
		},
	}
	self.setFeedbackDefinitions(feedbacks)
}
