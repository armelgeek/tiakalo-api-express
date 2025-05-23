const { vadProcessor } = require("./services/VadProcessor");

const lyricsText = `orogno za misy boko misy lavaka aroa
Mavita miaigna tsara na tsisy anao oh
Masoko aroe mavita mizaha ny tsara tsara nao
Fa tsy menace i...
Isaraka lava iaignako amnao
Ah! Adala nao dala nao za koa tia Aah
Foka nao foka no za nagnamia jiaby
Ijiaby
Gnegnenga anao mitera hoe tsara
Hoe tsisy asolo ano himoezako fogna aby eh
Oh aby e
Tsy amna koa isary gaigy eh
Tsy aty koa isary igaigy eh
Tsy amna koa isary gaigy eh
Tsy aty koa isary igaigy eh
Tsy amna koa isary gaigy eh
Tsy aty koa isary igaigy eh
Fa averiano zovy anao
Fa averiano zovy anao
Mievitegna mafy anao
Magnano anao mafy ano
Asa ino tianao atao
Tsy amino io fofon'aignako
Tsy ano kouny tompon'aignako oh
Ke iala za ty ho faty
Jere za fa velogna tsara ah
Vo maika aby zah falifaly 
Tsaratsara nao za mahita ah
Tsara lavitra ano io ma cherie oooh
Ah! Adala nao dala nao za koa tia Aah
Foka nao foka no za nagnamia jiaby
Ijiaby
Gnegnenga anao mitera hoe tsara
Hoe tsisy asolo ano himoezako fogna aby eh
Oh aby e
Tsy amna koa isary gaigy eh
Tsy aty koa isary igaigy eh
Tsy amna koa isary gaigy eh
Tsy aty koa isary igaigy eh
Tsy amna koa isary gaigy eh
Tsy aty koa isary igaigy eh
Fa averiano zovy anao
Fa averiano zovy anao
Tsy amna koa isary gaigy eh
Tsy aty koa isary igaigy eh
Tsy amna koa isary gaigy eh
Tsy aty koa isary igaigy eh
Tsy amna koa isary gaigy eh
Tsy aty koa isary igaigy eh
Fa averiano zovy anao
Fa averiano zovy anao`;
const vad = new VadProcessor();
vad.processAudioWithSync('1743975258455-1andbrulyqi', lyricsText).then((result) => {
    console.log('VAD Result:', result);
}
).catch((error) => {
    console.error('Error processing VAD:', error);
}
);

