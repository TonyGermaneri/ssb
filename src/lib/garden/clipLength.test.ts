import { describe, expect, it } from 'vitest'
import { CLIP_MAX, CLIP_MIN, CLIP_SECONDS, clipSecondsOf, composeCaption, defaultGarden, migrateGarden } from './garden'

describe('a VCO garden\'s CLIP length', () => {
  it('starts at the old fixed length, and an older garden gets it', () => {
    expect(defaultGarden().clipSeconds).toBe(CLIP_SECONDS)
    const old = { ...defaultGarden() } as Partial<ReturnType<typeof defaultGarden>>
    delete old.clipSeconds
    expect(migrateGarden(old).clipSeconds).toBe(CLIP_SECONDS)
  })
  it('is what a step asks the model for, kept within its range', () => {
    const g = { ...defaultGarden(), clipSeconds: 12.5 }
    expect(composeCaption(g, 0).seconds).toBe(12.5)
    expect(clipSecondsOf({ clipSeconds: 999 })).toBe(CLIP_MAX)
    expect(clipSecondsOf({ clipSeconds: 0.1 })).toBe(CLIP_MIN)
    expect(clipSecondsOf({ clipSeconds: NaN })).toBe(CLIP_SECONDS)
  })
})
