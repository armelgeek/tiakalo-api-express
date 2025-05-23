const { vadProcessor } = require("./services/VadProcessor");

const lyricsText = `Efa magnanio fitiavagna io mamay
Fa koa tsy zaka zio ambalao agny amizay
Koa popoko ataony anao kony mama , anh anh anh
Za malahelo anao kony Djadja,  anh anh anh
Amiako anao ilay tegna izy
Fa koa mbo kara io fo iaignanao mahakivy
Vaiavy tsara hely anao io sweety
Koa jaly tsy magneva sôranao
No No No
So give me time 
Ah oui Ah oui
Wanna make you smile
Ah oui Ah oui
So give me time 
Ah oui Ah oui
Wanna make you smile
Ah oui Ah oui
Life cool cool ataontsika romantique
Ceis tsy beau gosse fa lelahy romantique
Indesiko vacance anao mandeha Afrique
Africa oh, Africa
A Lagos fa tsy mitsetaka au congo
Ataova selfie atsika angala photos
Agny atsika mitsinjaka Zidjy "loco loco"
Oh mama , Oh mama
anh anh anh
Isanteteky mi-pou pou pou
anh anh anh
Tsisy ty hody anah ty idôko
Amiako anao ilay tegna izy
Fa koa mbo kara io fo iaignanao mahakivy
Vaiavy tsara hely anao io sweety
Koa jaly tsy magneva sôranao
No No No
So give me time 
Wanna make you smile
So give me time 
Wanna make you smile
Ka miangavy anao zaho alaiva tagnako
Amiako anao ny agnarako
Tavela aminao kony Kirikou
Ka miangavy anao zaho alaiva tagnako
Amiako anao ny agnarako
Tavela aminao kony Kirikou`;
const vad = new VadProcessor();
vad.processAudioWithSync('1743975258455-1andbrulyqi', lyricsText).then((result) => {
    console.log('VAD Result:', result);
}
).catch((error) => {
    console.error('Error processing VAD:', error);
}
);

