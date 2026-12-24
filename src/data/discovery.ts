import { cards, type StoreCard } from './studioMerch';
import { playlists } from './playlists';

const chapters = [
  ['barras-y-recuerdos','Barras & Recuerdos','You know the next line.','A Xolo with a bow tie, a coquí on the güiro and a skeleton behind the decks. These heavyweight tees pick up where the chorus leaves off.','barras-en-espanol'],
  ['bendita-fiebre','Bendita Fiebre','Meet me at the lights.','From a roof rack on a Vocho to the pop-up lights on Rotativo, six graphic tees for the cars we grew up hearing before we saw them.','low-rpm-cruising-hip-hop'],
  ['coqui','Coquí','The island keeps time.','A domino slaps the table. A cuatro starts up down the block. Follow our little coquí through six Puerto Rican scenes, from the first café to the last song of the parranda.','salsa-brava-y-sabrosa'],
  ['sin-tanto-ruido','Sin Tanto Ruido','From the baile to the block.','Find the trumpet in the plaza, the record on the ofrenda and the Xolo on the mic. The same cast turns up on graphic tees, all-over jerseys and pieces for home.','puro-cumbion-de-la-tia'],
  ['tanda-01','Tanda 01','Open late. Back mañana.','Our first run of corner-store signs, lucky tickets and lotería cards. Pick a print for the kitchen, a sticker for the record crate or a layer for the last bus home.','sabor-a-barrio'],
  ['sacred-heart','Sacred Heart','Where the needle drops.','The original Santo Desmadre mark in three forms. Wear the tee, reach for the hoodie after dark or put the three-inch sticker on the lid of your turntable case.','soul-on-wax-boom-bap'],
  ['tu-lugar-sigue-aqui','Tu Lugar Sigue Aquí','Para Fiona.','A sleeping Boxer, a collar tag and a marigold. Three quiet reminders of the ones who still have their place beside us.','boleros-de-medianoche'],
];
export function collectionName(p: StoreCard) {
  if (!p.chapter || p.chapter === 'Sacred Heart') return 'Sacred Heart';
  return p.key.startsWith('str-') ? p.chapter : 'Tanda 01';
}
export const collections = chapters.map(([slug,name,headline,story,sound]) => ({
  slug,name,headline,story, sound: playlists.find(p=>p.slug===sound)!,
  path: slug==='tu-lugar-sigue-aqui' ? '/'+slug+'/' : '/collections/'+slug+'/',
  items:cards.filter(p=>collectionName(p)===name),
})).filter(c=>c.items.length);
export const chapterFor = (p:StoreCard) => collections.find(c=>c.name===collectionName(p))!;

const mixes:Record<string,string> = {
  'rap-espanol-sin-filtro':'82 84 85', 'low-rpm-cruising-hip-hop':'80 79 14',
  'below-the-radar-underground':'02 18 33', 'barras-bass':'83 87 12',
  'golden-era-no-skips':'89 31 aguja', 'asada-after-hours':'62 64 abarrotes',
  'crate-digger-s-gold':'63 surco 47', 'guitarras-y-recuerdos':'56 57 90',
  'midnight-in-the-602':'17 19 24', 'sabor-a-barrio':'puesto 62 fio',
  'el-tio-del-norte':'55 93 78', 'dolidas-pero-sabrosas':'91 taller 06',
  'la-tia-puso-el-ambiente':'01 voy 58', 'puro-viejo-sabroso':'59 63 55',
  'perreo-de-la-vieja-escuela':'85 87 88', 'pen-game-elite-hip-hop':'84 47 09',
  'soul-on-wax-boom-bap':'14 31 tee', 'concrete-cocaine':'02 22 alacran',
  'salsa-brava-y-sabrosa':'70 66 65', 'merengue-de-marquesina':'74 88 01',
  'lofi-study-hall':'47 34 71', 'desert-focus-no-lyrics':'05 21 49',
  'la-vieja-escuela-nunca-muere':'86 72 89', 'corridos-de-ayer-y-siempre':'93 78 55',
  'boom-bap-after-dark':'18 14 aguja', 'barras-en-espanol':'82 85 92',
  'puro-cumbion-de-la-tia':'60 01 58', 'bachata-bendita':'90 03 chispa',
  'tejano-de-oro':'55 56 11', 'freestyle-pa-los-viejitos':'vuelta 87 76',
  'lowrider-oldies':'76 77 05', 'corridos-tumbados':'78 93 maguey',
  'sudor-y-sabor':'12 13 43', 'atardecer-en-el-desierto':'05 92 19',
  'road-trip-pal-rancho':'77 81 78', 'boleros-de-medianoche':'57 06 03',
  'banda-pa-la-pista':'61 59 58',
};
const pick = (keys:string) => keys.split(' ').map(k=>cards.find(p=>p.key===(/^\d+$/.test(k)?'str-'+k:k))).filter((v):v is StoreCard=>!!v);
export const playlistPicks = (title:string) => pick(mixes[playlists.find(p=>p.title===title)?.slug ?? ''] ?? '');
export function recommendations(p:StoreCard) {
  const {items}=chapterFor(p);
  const start=items.indexOf(p)+1;
  const more=[...items.slice(start),...items.slice(0,start-1)].slice(0,2);
  const pairs:Record<string,string>={
    '17':'20 24', '19':'23 45', '21':'17 54', '20':'17 24', '24':'20 17',
    '01':'14 31','02':'18 33','03':'aguja 14','04':'21 31','05':'19 23','06':'14 47',
    '07':'32 44','08':'49 15','09':'22 33','10':'31 aguja','11':'13 43',
    '15':'34 23','16':'12 22','22':'09 18','23':'05 19','31':'14 47','32':'07 44','33':'18 25','34':'15 49',
    '43':'17 20','44':'32 07','45':'53 46','46':'45 18','47':'31 14','48':'tee 31','49':'08 34',
    '51':'53 54','52':'54 53','53':'54 45','54':'53 52',
    '70':'19 31','71':'45 31','72':'14 aguja','73':'15 33','74':'22 24','75':'14 31',
    '76':'17 24','77':'15 aguja','78':'17 maguey','79':'22 aguja','80':'14 22','81':'15 32',
    '82':'14 31','83':'aguja 22','84':'17 24','85':'14 33','86':'31 47','87':'22 24',
    '88':'19 31','89':'aguja 33','90':'14 48','91':'19 45','92':'15 32','93':'17 maguey',
    surco:'14 aguja', transbordo:'camion 22',lunes:'maguey 31',taller:'45 fio',abarrotes:'puesto pilon',
    paro:'14 aguja',puesto:'abarrotes pilon',desvelada:'45 47',camion:'transbordo 47',pilon:'abarrotes puesto',
    valiente:'alacran puesto',alacran:'valiente 22',vuelta:'aguja 31',chispa:'22 maguey',voy:'aguja fio',
    fio:'modo 45',modo:'fio 17',aire:'maguey 22',aguja:'surco 31',maguey:'aire 17',cruzado:'aguja 22',
    '40':'41 42', '41':'40 42', '42':'40 41', '12':'13 43','13':'12 11',
    '35':'36 32','36':'35 32','37':'38 53','38':'37 53','14':'31 47',
    '67':'69 68','68':'69 67','69':'68 67','18':'33 25','25':'18 33',
  };
  const wear=/tee|shirt|jersey|tank/i.test(p.name);
  const companion=pick(pairs[p.key.startsWith('str-') ? p.key.slice(4) : p.key]??(wear?'17 aguja 31 14 21':'tee 31 aguja 19 47'));
  const look=Array.from(new Set([...companion,...pick('aguja 31 19 21 47 45 54')]))
    .filter(x=>x.key!==p.key&&!more.includes(x)).slice(0,2);
  return {more,look};
}
