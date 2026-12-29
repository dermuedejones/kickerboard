export const sayings: readonly string[] = [
  'Für Stadionstimmung reichen manchmal vier Leute und ein Tisch.',
  'Ein guter Pass ist ein Kompliment mit Anlauf.',
  'Die Bande spielt am liebsten Doppel.',
  'Dein Handgelenk hat heute mehr Kilometer gemacht als der ganze Sturm.',
  'Das schönste Tor ist das, bei dem beide Seiten kurz klatschen.',
  'Fünf Tore passen in ein Spiel. Wie viel Lachen reinpasst, ist offen.',
  'Wenn der Ball im Winkel landet, darf der Mundwinkel gleich mit hoch.',
  'Am Kicker steht die ganze Mannschaft hinter dir. Oder vor dir.',
  'Auch ein Kullerball darf mit großem Jubel ins Ziel.',
  'Wer den Pfosten trifft, hat ein gutes Gespür für den Rahmen.',
  'Manche Freundschaft beginnt mit der Frage, ob noch ein Platz frei ist.',
  'Die besten Spielzüge erkennt man am überraschten Blick im eigenen Team.',
  'Ein bisschen Mut passt durch die kleinste Lücke.',
  'Der Ball ist winzig. Das Grinsen nach einer Parade ist riesig.',
  'Beim Kicken darf der Alltag ruhig mal auf die Ersatzbank.',
  'Ein Rückstand ist ein prima Start für eine Aufholjagd.',
  'Eine starke Abwehr schenkt dem Sturm Zeit für verrückte Ideen.',
  'Der kürzeste Weg zum Tor führt manchmal über zwei Banden.',
  'Am Tisch sind selbst die größten Talente nur eine Handbreit groß.',
  'Ein Doppel beginnt mit vier Händen und gelingt mit einem Blick.',
  'Kleine Figuren, große Gefühle und zum Glück kein Abseits.',
  'Die beste Taktik für einen langen Abend heißt Revanche.',
  'Selbst kopfüber bleibt dein Torwart voll im Spiel.',
  'Am Kicker kann ein kleiner Wackler ein richtig guter Plan sein.',
  'Auf dem Weg zum Tor darf der Ball ruhig noch Freunde treffen.',
  'Der Torwart hat Fernweh. Er schießt direkt aufs andere Tor.',
  'Der Applaus für eine Glanzparade passt auf keine Anzeigetafel.',
  'Ein Tor in Zeitlupe kann man schon unterwegs feiern.',
  'Ein Augenzwinkern reicht für die kürzeste Teambesprechung der Welt.',
  'Der Ball hat keinen Lieblingsplatz. Zeig ihm mal die lange Ecke.',
  'Die spannendsten Geschichten am Tisch beginnen beim vierten Gegentor.',
  'Jeder Seitenwechsel ist eine Chance auf die Schokoladenseite.',
  'So viel Fußball auf so wenig Rasen schafft nur der Kicker.',
  'An der Fünferreihe hast du gleich fünf Chancen auf den perfekten Pass.',
  'Der Ball rollt weiter. Das Lachen bleibt am Tisch.',
  'Ein fairer Handschlag ist der schönste Schlussstrich unter ein Spiel.',
  'Du hast den Dreh raus. Die Figuren nicken schon.',
  'Im Doppel ist geteilte Freude doppelte Lautstärke.',
  'Für den nächsten Traumtreffer liegt der Ball schon bereit.',
  'Für die kleinste La Ola der Welt reicht die Fünferreihe.',
  'Wenn alle am Tisch mitfiebern, hat die Heizung Pause.',
  'Ein Pass durch die Mitte spart zwei Umwege und kostet ein wenig Mut.',
  'Wer am Kicker die Ruhe bewahrt, hört die Lücke schon rufen.',
  'Auch ein Glückstor braucht jemanden, der den Ball losschickt.',
  'Vier Tischbeine tragen erstaunlich viel Begeisterung.',
  'Der beste Platz für echte Fans ist direkt am Griff.',
  'Ein Zentimeter Platz reicht für ein Tor, von dem alle morgen reden.',
  'Ein Querpass sagt manchmal mehr als eine ganze Kabinenansprache.',
  'Beim letzten Ball hält sogar die Bande den Atem an.',
  'Noch eine Runde ist am Kicker die schönste Form von Applaus.',
]

export function shuffledSayings(previous?: string): string[] {
  const deck = [...sayings]
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const swap = deck[i]
    deck[i] = deck[j]
    deck[j] = swap
  }
  // Keep the first draw fresh even at the boundary between two decks.
  if (deck[0] === previous) {
    const next = 1 + Math.floor(Math.random() * (deck.length - 1))
    deck[0] = deck[next]
    deck[next] = previous
  }
  return deck
}
