/**
 * Approved Spotify playlists for Santo Desmadre.
 * Salsa, merengue, lofi study and focus playlists were added 2026-12-04.
 * 17 of 18 match the original set. Barras & bass is the only exception:
 * it keeps the approved current 40-track ID (2ZFGtchrjQgEszKBkdphfp);
 * the original 50-track ID was 0zC25GcfdJdmH38D9XlRwA (do not swap without owner approval).
 */
export interface Playlist {
  slug: string;
  title: string;
  description: string;
  spotifyUrl: `https://open.spotify.com/playlist/${string}`;
}

export const playlists: Playlist[] = [
  {
    "slug": "rap-espanol-sin-filtro",
    "title": "Rap Español Sin Filtro",
    "description": "Rap en español sin censura. Barras pesadas, conciencia, calle y cultura. Letras que pegan y beats que no necesitan permiso.",
    "spotifyUrl": "https://open.spotify.com/playlist/5MhYgwj9EG2mLh7TsiE97p"
  },
  {
    "slug": "low-rpm-cruising-hip-hop",
    "title": "Low RPM Cruising Hip-Hop",
    "description": "Windows down, volume up. Smooth flows, mellow beats and late-night cruising music. Take the long way home.",
    "spotifyUrl": "https://open.spotify.com/playlist/4jlWXea5jCVHu6bJqAMY95"
  },
  {
    "slug": "below-the-radar-underground",
    "title": "Below the Radar Underground",
    "description": "Hidden gems, emerging artists and underground tracks the algorithm hasn't put you onto yet. English and Spanish discoveries worth turning up.",
    "spotifyUrl": "https://open.spotify.com/playlist/1q00mv2ciPsSYGDG2XWkx9"
  },
  {
    "slug": "barras-bass",
    "title": "Barras & bass",
    "description": "Underground hip-hop meets Latin rap. Heavy bass, soulful samples, gritty production and clever wordplay",
    "spotifyUrl": "https://open.spotify.com/playlist/2ZFGtchrjQgEszKBkdphfp"
  },
  {
    "slug": "golden-era-no-skips",
    "title": "Golden Era No Skips",
    "description": "Back when albums mattered. Golden-era hip-hop, deep cuts and classics you never skip.",
    "spotifyUrl": "https://open.spotify.com/playlist/1bb9mEbkpGWPjuXoaQhaa1"
  },
  {
    "slug": "asada-after-hours",
    "title": "Asada After Hours",
    "description": "Se prendió el carbón y ya nadie se quiere ir. Puras rolas para la carne asada, el baile y la última ronda.",
    "spotifyUrl": "https://open.spotify.com/playlist/1FmjYVMpbNGPC4yz60Axws"
  },
  {
    "slug": "crate-digger-s-gold",
    "title": "Crate Digger's Gold",
    "description": "Before the beat, there was the record. Soul, funk and breaks dug straight from the crates.",
    "spotifyUrl": "https://open.spotify.com/playlist/6ij8YuHesQsIwC82ojaWpl"
  },
  {
    "slug": "guitarras-y-recuerdos",
    "title": "Guitarras y Recuerdos",
    "description": "Rock en español para cantar a gritos, recordar otros tiempos y subirle sin pena.",
    "spotifyUrl": "https://open.spotify.com/playlist/4JPZaDOovGpKDbDnMgKIbT"
  },
  {
    "slug": "midnight-in-the-602",
    "title": "Midnight In The 602",
    "description": "After dark in the desert. Smooth R&B, velvet basslines and slow-motion city lights.",
    "spotifyUrl": "https://open.spotify.com/playlist/5pPNv4amvYxhtAGKNmOjpG"
  },
  {
    "slug": "sabor-a-barrio",
    "title": "Sabor a Barrio",
    "description": "Cumbia de barrio, sonidero y pura fiesta. Desde el primer acorde ya se armó el baile.",
    "spotifyUrl": "https://open.spotify.com/playlist/0c2nKgQhKoWrL34eY9CCDZ"
  },
  {
    "slug": "el-tio-del-norte",
    "title": "El Tío del Norte",
    "description": "Acordeón, bajo sexto y puros clásicos que nunca pasan de moda. Norteñas, corridos y banda para la carnita asada y las cheves.",
    "spotifyUrl": "https://open.spotify.com/playlist/70GuoN9rx74MXMi0PZnK1B"
  },
  {
    "slug": "dolidas-pero-sabrosas",
    "title": "Dolidas Pero Sabrosas",
    "description": "Para cantar a todo pulmón, recordar al ex y servirse otra. Baladas, románticas y puro despecho del bueno.",
    "spotifyUrl": "https://open.spotify.com/playlist/0Rb8sX5Q9NoOZtDAiSSjZU"
  },
  {
    "slug": "la-tia-puso-el-ambiente",
    "title": "La Tía Puso El Ambiente",
    "description": "Cuando la tía se adueña de la bocina, empieza la fiesta. Cumbias, tropicales y clásicos para bailar hasta que duelan los pies.",
    "spotifyUrl": "https://open.spotify.com/playlist/1CVG6lFcQ6JnrfxebpziNi"
  },
  {
    "slug": "puro-viejo-sabroso",
    "title": "Puro Viejo Sabroso",
    "description": "Para los que crecieron con música de verdad. Rancheras, mariachi y joyitas de la época dorada de la música mexicana. Puro orgullo y sentimiento.",
    "spotifyUrl": "https://open.spotify.com/playlist/6xUpsG4q68myeyaaYL5M0Z"
  },
  {
    "slug": "perreo-de-la-vieja-escuela",
    "title": "Perreo De La Vieja Escuela",
    "description": "Antes de que fuera comercial. Reggaetón de la mata, dembow pesado y clásicos del underground. Perreo como se hacía antes.",
    "spotifyUrl": "https://open.spotify.com/playlist/4MRUvEc9yHako5Jnorq4k9"
  },
  {
    "slug": "pen-game-elite-hip-hop",
    "title": "Pen Game Elite Hip-Hop",
    "description": "No gimmicks. No filler. Just elite wordplay, sharp storytelling and lyrical craftsmanship. Every verse earns its spot.",
    "spotifyUrl": "https://open.spotify.com/playlist/6QHPYEDNW2zNFQkSG14ZGK"
  },
  {
    "slug": "soul-on-wax-boom-bap",
    "title": "Soul On Wax Boom Bap",
    "description": "Dusty records, soulful samples and timeless lyricism. Boom bap and deep cuts for the hip-hop purists.",
    "spotifyUrl": "https://open.spotify.com/playlist/4nvLFjDZjQTV5DhnL1lWZy"
  },
  {
    "slug": "concrete-cocaine",
    "title": "Concrete & Cocaine",
    "description": "Dirty samples, cold production and street poetry. Underground rap for people who appreciate the grit, the storytelling and the bars.",
    "spotifyUrl": "https://open.spotify.com/playlist/4X2wMNT1sxZIJ1gzAxndfU"
  },
  {
    "slug": "salsa-brava-y-sabrosa",
    "title": "Salsa Brava y Sabrosa",
    "description": "De Fania a la salsa romántica. Trombones, timbales y soneos para bailar pegadito hasta que cierren el salón.",
    "spotifyUrl": "https://open.spotify.com/playlist/0xJS3z9hrbbSRPRs9ea1ba"
  },
  {
    "slug": "merengue-de-marquesina",
    "title": "Merengue de Marquesina",
    "description": "Güira, tambora y puro merengue de los 80 y 90. El que no baila con esto es porque no ha llegado a la fiesta.",
    "spotifyUrl": "https://open.spotify.com/playlist/4iyFkGBAz2Jd4LcFPA9eK1"
  },
  {
    "slug": "lofi-study-hall",
    "title": "Lofi Study Hall",
    "description": "Dusty lofi beats, jazzy chords and soft vinyl crackle. Put on your headphones, open the books and stay a while.",
    "spotifyUrl": "https://open.spotify.com/playlist/1WOk6lArTTwi62Ab6xwP42"
  },
  {
    "slug": "desert-focus-no-lyrics",
    "title": "Desert Focus, No Lyrics",
    "description": "Instrumental chillhop, downtempo and ambient beats for deep work. No words, no distractions, just the next task.",
    "spotifyUrl": "https://open.spotify.com/playlist/3DeGM1qFPAhyGpO8zL3HR4"
  },
  {
    "slug": "la-vieja-escuela-nunca-muere",
    "title": "La Vieja Escuela Nunca Muere",
    "description": "Rancheras, norteñas y clásicos mexicanos que se saben de memoria en cada casa. Para los que crecieron con la radio del abuelo prendida.",
    "spotifyUrl": "https://open.spotify.com/playlist/6YOxXUlseixawCp8CJko5f"
  },
  {
    "slug": "corridos-de-ayer-y-siempre",
    "title": "Corridos de Ayer y Siempre",
    "description": "Corridos clásicos y música norteña con historia. Acordeón, bajo sexto y relatos que se cantan de generación en generación.",
    "spotifyUrl": "https://open.spotify.com/playlist/3TkUWuLDrOt4FrQetNNE2E"
  },
  {
    "slug": "boom-bap-after-dark",
    "title": "Boom Bap After Dark",
    "description": "Underground hip-hop for the late shift. Gritty drums, dusty loops and raw lyricism after the streetlights come on.",
    "spotifyUrl": "https://open.spotify.com/playlist/33JjZcyT7HkQ9oo97Cbrli"
  },
  {
    "slug": "barras-en-espanol",
    "title": "Barras en Español",
    "description": "Rap latino con letras pesadas y cultura underground. Del barrio a la cabina, puras barras en nuestro idioma.",
    "spotifyUrl": "https://open.spotify.com/playlist/6UHgl2uQEfWYRk49axfj1c"
  },
  {
    "slug": "puro-cumbion-de-la-tia",
    "title": "Puro Cumbión de la Tía",
    "description": "Cumbias que no pueden faltar en la fiesta familiar. La tía ya agarró la bocina y de aquí nadie se sienta.",
    "spotifyUrl": "https://open.spotify.com/playlist/3trZDfIhM9VjTyzmCKWTDZ"
  },
  {
    "slug": "bachata-bendita",
    "title": "Bachata Bendita",
    "description": "Bachata pa' dedicar, pa' llorar y pa' bailar pegadito. Del Bronx a Santo Domingo, de Aventura a Juan Luis Guerra.",
    "spotifyUrl": "https://open.spotify.com/playlist/3CKeeyHIjqQwKQkUtuFb65"
  },
  {
    "slug": "tejano-de-oro",
    "title": "Tejano de Oro",
    "description": "Selena, La Mafia, Intocable y puro sonido tejano. Del Valle de Texas pa'l mundo, con acordeón y teclado.",
    "spotifyUrl": "https://open.spotify.com/playlist/1aUQtDzViyOO8KQZzSIera"
  },
  {
    "slug": "freestyle-pa-los-viejitos",
    "title": "Freestyle Pa' Los Viejitos",
    "description": "Old-school freestyle from the roller rink to the backyard. Drum machines, heartbreak and the songs your tías still dance to.",
    "spotifyUrl": "https://open.spotify.com/playlist/7viu9ghiR94RDXOfyG4btC"
  },
  {
    "slug": "lowrider-oldies",
    "title": "Lowrider Oldies",
    "description": "Sunday cruise music. Sweet soul, doo-wop and Chicano oldies for slow rides, hydraulics and the whole block outside.",
    "spotifyUrl": "https://open.spotify.com/playlist/2B8YCyZAgeGZtU9ybVXm4o"
  },
  {
    "slug": "corridos-tumbados",
    "title": "Corridos Tumbados",
    "description": "La nueva escuela del corrido. Requintos, trap y historias de la calle, de Hermosillo a L.A.",
    "spotifyUrl": "https://open.spotify.com/playlist/6aBFHmdRPb2Xjhplqy6jr4"
  },
  {
    "slug": "sudor-y-sabor",
    "title": "Sudor y Sabor",
    "description": "Workout fuel in two languages. Hip-hop, reggaetón and big hooks with enough bass to finish the last set.",
    "spotifyUrl": "https://open.spotify.com/playlist/2jTNFFKqH7fanrukGi29QM"
  },
  {
    "slug": "atardecer-en-el-desierto",
    "title": "Atardecer en el Desierto",
    "description": "Golden hour on the patio. Mellow psych, bossa, Latin indie and slow grooves while the sky turns orange.",
    "spotifyUrl": "https://open.spotify.com/playlist/2sIeS9sKXSK6RkLqndGrSG"
  },
  {
    "slug": "road-trip-pal-rancho",
    "title": "Road Trip Pa'l Rancho",
    "description": "Tank full, snacks ready, the whole family singing along. Bilingual classics for long highways and border crossings.",
    "spotifyUrl": "https://open.spotify.com/playlist/1h7qKmFwTDdTNHJItJEOKm"
  },
  {
    "slug": "boleros-de-medianoche",
    "title": "Boleros de Medianoche",
    "description": "Tríos, requintos y romance de los que ya no se escriben. Boleros para la serenata, la copa y el último baile.",
    "spotifyUrl": "https://open.spotify.com/playlist/4KevMH0m0xRkxxhSebYeWE"
  },
  {
    "slug": "banda-pa-la-pista",
    "title": "Banda Pa' la Pista",
    "description": "Tuba, tambora y metales a todo volumen. Banda sinaloense para la boda, la quince y la pista llena.",
    "spotifyUrl": "https://open.spotify.com/playlist/63lwyV5vuGXvIQEWQostdA"
  }
];
