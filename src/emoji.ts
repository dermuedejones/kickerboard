// Display order in the picker and in the per-emoji counts.
export const emojiNames = {
  '👍': 'Daumen hoch', '❤️': 'Herz', '😂': 'Zum Lachen', '🔥': 'Feuer', '👏': 'Applaus', '😮': 'Staunen',
  '⚽': 'Fußball', '🥅': 'Tor!', '🎉': 'Konfetti', '🥳': 'Party', '🙌': 'Jubel', '📣': 'Anfeuern',
} as const
export type Emoji = keyof typeof emojiNames
export const emojis = Object.keys(emojiNames) as Emoji[]
export type ReactionKind = 'tournament' | 'match' | 'photo' | 'entry'
export type ReactionItem = {
  kind: ReactionKind
  id: string
  counts: Partial<Record<Emoji, number>>
  mine: Emoji | null
}
