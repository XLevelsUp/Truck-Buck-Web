import type { Locale, PrefixedLocale } from "@/i18n/locales";

/*
 * Truck, city and state names on translated pages. The catalogue in Supabase
 * holds English names only, so they are translated here, by slug or by the
 * English text. Anything not listed (a city ops add later) shows in English.
 *
 * DRAFT TRANSLATION, reviewed together with the rest of each language (NFC-22).
 */
type Names = Record<PrefixedLocale, string>;

const cities: Record<string, Names> = {
  bengaluru: { hi: "बेंगलुरु", ta: "பெங்களூரு", kn: "ಬೆಂಗಳೂರು", te: "బెంగళూరు" },
  chennai: { hi: "चेन्नई", ta: "சென்னை", kn: "ಚೆನ್ನೈ", te: "చెన్నై" },
  coimbatore: { hi: "कोयंबटूर", ta: "கோயம்புத்தூர்", kn: "ಕೊಯಮತ್ತೂರು", te: "కోయంబత్తూరు" },
  erode: { hi: "ईरोड", ta: "ஈரோடு", kn: "ಈರೋಡ್", te: "ఈరోడ్" },
  hyderabad: { hi: "हैदराबाद", ta: "ஹைதராபாத்", kn: "ಹೈದರಾಬಾದ್", te: "హైదరాబాద్" },
  kochi: { hi: "कोच्चि", ta: "கொச்சி", kn: "ಕೊಚ್ಚಿ", te: "కొచ్చి" },
  madurai: { hi: "मदुरै", ta: "மதுரை", kn: "ಮಧುರೈ", te: "మధురై" },
  mumbai: { hi: "मुंबई", ta: "மும்பை", kn: "ಮುಂಬೈ", te: "ముంబై" },
  pune: { hi: "पुणे", ta: "புனே", kn: "ಪುಣೆ", te: "పుణె" },
  salem: { hi: "सेलम", ta: "சேலம்", kn: "ಸೇಲಂ", te: "సేలం" },
  tiruppur: { hi: "तिरुप्पूर", ta: "திருப்பூர்", kn: "ತಿರುಪ್ಪೂರ್", te: "తిరుప్పూర్" },
  vijayawada: { hi: "विजयवाड़ा", ta: "விஜயவாடா", kn: "ವಿಜಯವಾಡ", te: "విజయవాడ" },
  delhi: { hi: "दिल्ली", ta: "டெல்லி", kn: "ದೆಹಲಿ", te: "ఢిల్లీ" },
  gurugram: { hi: "गुरुग्राम", ta: "குருகிராம்", kn: "ಗುರುಗ್ರಾಮ", te: "గురుగ్రామ్" },
  ambala: { hi: "अंबाला", ta: "அம்பாலா", kn: "ಅಂಬಾಲಾ", te: "అంబాలా" },
  haridwar: { hi: "हरिद्वार", ta: "ஹரித்வார்", kn: "ಹರಿದ್ವಾರ", te: "హరిద్వార్" },
  jaipur: { hi: "जयपुर", ta: "ஜெய்ப்பூர்", kn: "ಜೈಪುರ", te: "జైపూర్" },
  kanpur: { hi: "कानपुर", ta: "கான்பூர்", kn: "ಕಾನ್ಪುರ", te: "కాన్పూర్" },
  ludhiana: { hi: "लुधियाना", ta: "லூதியானா", kn: "ಲೂಧಿಯಾನ", te: "లూధియానా" },
  rudrapur: { hi: "रुद्रपुर", ta: "ருத்ரபூர்", kn: "ರುದ್ರಪುರ", te: "రుద్రపూర్" },
  bhubaneswar: { hi: "भुवनेश्वर", ta: "புவனேஸ்வர்", kn: "ಭುವನೇಶ್ವರ", te: "భువనేశ్వర్" },
  durgapur: { hi: "दुर्गापुर", ta: "துர்காபூர்", kn: "ದುರ್ಗಾಪುರ", te: "దుర్గాపూర్" },
  guwahati: { hi: "गुवाहाटी", ta: "குவாஹாட்டி", kn: "ಗುವಾಹಟಿ", te: "గువాహటి" },
  kolkata: { hi: "कोलकाता", ta: "கொல்கத்தா", kn: "ಕೋಲ್ಕತ್ತಾ", te: "కోల్‌కతా" },
  patna: { hi: "पटना", ta: "பாட்னா", kn: "ಪಾಟ್ನಾ", te: "పాట్నా" },
  raipur: { hi: "रायपुर", ta: "ராய்ப்பூர்", kn: "ರಾಯಪುರ", te: "రాయ్‌పూర్" },
  ranchi: { hi: "रांची", ta: "ராஞ்சி", kn: "ರಾಂಚಿ", te: "రాంచీ" },
  rourkela: { hi: "राउरकेला", ta: "ரூர்கேலா", kn: "ರೂರ್ಕೆಲಾ", te: "రూర్కెలా" },
  siliguri: { hi: "सिलीगुड़ी", ta: "சிலிகுரி", kn: "ಸಿಲಿಗುರಿ", te: "సిలిగురి" },
  ahmedabad: { hi: "अहमदाबाद", ta: "அகமதாபாத்", kn: "ಅಹಮದಾಬಾದ್", te: "అహ్మదాబాద్" },
  aurangabad: { hi: "औरंगाबाद", ta: "ஔரங்காபாத்", kn: "ಔರಂಗಾಬಾದ್", te: "ఔరంగాబాద్" },
  panjim: { hi: "पणजी", ta: "பனாஜி", kn: "ಪಣಜಿ", te: "పనాజీ" },
  indore: { hi: "इंदौर", ta: "இந்தூர்", kn: "ಇಂದೋರ್", te: "ఇండోర్" },
  jabalpur: { hi: "जबलपुर", ta: "ஜபல்பூர்", kn: "ಜಬಲ್ಪುರ", te: "జబల్‌పూర్" },
  nagpur: { hi: "नागपुर", ta: "நாக்பூர்", kn: "ನಾಗಪುರ", te: "నాగ్‌పూర్" },
  rajkot: { hi: "राजकोट", ta: "ராஜ்கோட்", kn: "ರಾಜ್‌ಕೋಟ್", te: "రాజ్‌కోట్" },
  surat: { hi: "सूरत", ta: "சூரத்", kn: "ಸೂರತ್", te: "సూరత్" },
  vapi: { hi: "वापी", ta: "வாபி", kn: "ವಾಪಿ", te: "వాపి" },
  mysuru: { hi: "मैसूरु", ta: "மைசூரு", kn: "ಮೈಸೂರು", te: "మైసూరు" },
  puducherry: { hi: "पुडुचेरी", ta: "புதுச்சேரி", kn: "ಪುದುಚೇರಿ", te: "పుదుచ్చేరి" },
  tirunelveli: { hi: "तिरुनेलवेली", ta: "திருநெல்வேலி", kn: "ತಿರುನೆಲ್ವೇಲಿ", te: "తిరునెల్వేలి" },
  tiruchirappalli: { hi: "तिरुचिरापल्ली", ta: "திருச்சிராப்பள்ளி", kn: "ತಿರುಚಿರಾಪಳ್ಳಿ", te: "తిరుచిరాపల్లి" },
  visakhapatnam: { hi: "विशाखापत्तनम", ta: "விசாகப்பட்டினம்", kn: "ವಿಶಾಖಪಟ್ಟಣಂ", te: "విశాఖపట్నం" },
};

const states: Record<string, Names> = {
  "Andhra Pradesh": {
    hi: "आंध्र प्रदेश",
    ta: "ஆந்திரப் பிரதேசம்",
    kn: "ಆಂಧ್ರ ಪ್ರದೇಶ",
    te: "ఆంధ్రప్రదేశ్",
  },
  Karnataka: { hi: "कर्नाटक", ta: "கர்நாடகா", kn: "ಕರ್ನಾಟಕ", te: "కర్ణాటక" },
  Kerala: { hi: "केरल", ta: "கேரளா", kn: "ಕೇರಳ", te: "కేరళ" },
  Maharashtra: { hi: "महाराष्ट्र", ta: "மகாராஷ்டிரா", kn: "ಮಹಾರಾಷ್ಟ್ರ", te: "మహారాష్ట్ర" },
  "Tamil Nadu": { hi: "तमिलनाडु", ta: "தமிழ்நாடு", kn: "ತಮಿಳುನಾಡು", te: "తమిళనాడు" },
  Telangana: { hi: "तेलंगाना", ta: "தெலங்கானா", kn: "ತೆಲಂಗಾಣ", te: "తెలంగాణ" },
  Assam: { hi: "असम", ta: "அசாம்", kn: "ಅಸ್ಸಾಂ", te: "అస్సాం" },
  Bihar: { hi: "बिहार", ta: "பீகார்", kn: "ಬಿಹಾರ", te: "బీహార్" },
  Chhattisgarh: { hi: "छत्तीसगढ़", ta: "சத்தீஸ்கர்", kn: "ಛತ್ತೀಸ್‌ಗಢ", te: "ఛత్తీస్‌గఢ్" },
  Delhi: { hi: "दिल्ली", ta: "டெல்லி", kn: "ದೆಹಲಿ", te: "ఢిల్లీ" },
  Goa: { hi: "गोवा", ta: "கோவா", kn: "ಗೋವಾ", te: "గోవా" },
  Gujarat: { hi: "गुजरात", ta: "குஜராத்", kn: "ಗುಜರಾತ್", te: "గుజరాత్" },
  Haryana: { hi: "हरियाणा", ta: "ஹரியானா", kn: "ಹರಿಯಾಣ", te: "హర్యానా" },
  Jharkhand: { hi: "झारखंड", ta: "ஜார்கண்ட்", kn: "ಜಾರ್ಖಂಡ್", te: "జార్ఖండ్" },
  "Madhya Pradesh": { hi: "मध्य प्रदेश", ta: "மத்தியப் பிரதேசம்", kn: "ಮಧ್ಯಪ್ರದೇಶ", te: "మధ్యప్రదేశ్" },
  Odisha: { hi: "ओडिशा", ta: "ஒடிசா", kn: "ಒಡಿಶಾ", te: "ఒడిశా" },
  Puducherry: { hi: "पुडुचेरी", ta: "புதுச்சேரி", kn: "ಪುದುಚೇರಿ", te: "పుదుచ్చేరి" },
  Punjab: { hi: "पंजाब", ta: "பஞ்சாப்", kn: "ಪಂಜಾಬ್", te: "పంజాబ్" },
  Rajasthan: { hi: "राजस्थान", ta: "ராஜஸ்தான்", kn: "ರಾಜಸ್ಥಾನ", te: "రాజస్థాన్" },
  "Uttar Pradesh": { hi: "उत्तर प्रदेश", ta: "உத்தரப் பிரதேசம்", kn: "ಉತ್ತರ ಪ್ರದೇಶ", te: "ఉత్తర ప్రదేశ్" },
  Uttarakhand: { hi: "उत्तराखंड", ta: "உத்தராகண்ட்", kn: "ಉತ್ತರಾಖಂಡ", te: "ఉత్తరాఖండ్" },
  "West Bengal": { hi: "पश्चिम बंगाल", ta: "மேற்கு வங்காளம்", kn: "ಪಶ್ಚಿಮ ಬಂಗಾಳ", te: "పశ్చిమ బెంగాల్" },
};

/** Words truck names are made of ("Open body 19 ft"). SXL and MXL stay as they are. */
const truckWords: Record<string, Names> = {
  "Mini truck": { hi: "मिनी ट्रक", ta: "மினி லாரி", kn: "ಮಿನಿ ಲಾರಿ", te: "మినీ లారీ" },
  "Open body": { hi: "खुली बॉडी", ta: "திறந்த பாடி", kn: "ತೆರೆದ ಬಾಡಿ", te: "ఓపెన్ బాడీ" },
  Refrigerated: {
    hi: "रेफ़्रिजरेटेड",
    ta: "குளிர்சாதன லாரி",
    kn: "ಶೀತಲೀಕೃತ ಲಾರಿ",
    te: "రిఫ్రిజిరేటెడ్ లారీ",
  },
  Container: { hi: "कंटेनर", ta: "கண்டெய்னர்", kn: "ಕಂಟೇನರ್", te: "కంటైనర్" },
  Trailer: { hi: "ट्रेलर", ta: "டிரெய்லர்", kn: "ಟ್ರೇಲರ್", te: "ట్రైలర్" },
  Pickup: { hi: "पिकअप", ta: "பிக்கப்", kn: "ಪಿಕಪ್", te: "పికప్" },
  Truck: { hi: "ट्रक", ta: "லாரி", kn: "ಲಾರಿ", te: "లారీ" },
  tyre: { hi: "टायर", ta: "டயர்", kn: "ಚಕ್ರ", te: "టైర్లు" },
  ft: { hi: "फ़ीट", ta: "அடி", kn: "ಅಡಿ", te: "అడుగులు" },
};
const TRUCK_WORD = new RegExp(`\\b(?:${Object.keys(truckWords).join("|")})\\b`, "g");

const goodFor: Record<string, Names> = {
  "Pallets, packaged goods": {
    hi: "पैलेट, पैक किया सामान",
    ta: "பேலட்டுகள், பேக் செய்த சரக்கு",
    kn: "ಪ್ಯಾಲೆಟ್‌ಗಳು, ಪ್ಯಾಕ್ ಮಾಡಿದ ಸರಕು",
    te: "ప్యాలెట్లు, ప్యాక్ చేసిన సరుకు",
  },
  "Packaged goods, auto parts": {
    hi: "पैक किया सामान, ऑटो पार्ट्स",
    ta: "பேக் செய்த சரக்கு, வாகன உதிரிபாகங்கள்",
    kn: "ಪ್ಯಾಕ್ ಮಾಡಿದ ಸರಕು, ವಾಹನದ ಬಿಡಿಭಾಗಗಳು",
    te: "ప్యాక్ చేసిన సరుకు, వాహన విడిభాగాలు",
  },
  "Bulky cartons, white goods": {
    hi: "बड़े कार्टन, घरेलू उपकरण",
    ta: "பெரிய பெட்டிகள், வீட்டு உபகரணங்கள்",
    kn: "ದೊಡ್ಡ ಪೆಟ್ಟಿಗೆಗಳು, ಗೃಹೋಪಕರಣಗಳು",
    te: "పెద్ద పెట్టెలు, గృహోపకరణాలు",
  },
  "Light, high-volume cargo": {
    hi: "हल्का, ज़्यादा जगह लेने वाला माल",
    ta: "எடை குறைந்த, அதிக இடம் பிடிக்கும் சரக்கு",
    kn: "ಹಗುರವಾದ, ಹೆಚ್ಚು ಜಾಗ ಬೇಕಾಗುವ ಸರಕು",
    te: "తేలికైన, ఎక్కువ చోటు పట్టే సరుకు",
  },
  "High-volume, weather-sensitive cargo": {
    hi: "ज़्यादा जगह लेने वाला, मौसम से बचाने वाला माल",
    ta: "அதிக இடம் பிடிக்கும், மழை வெயில் படக்கூடாத சரக்கு",
    kn: "ಹೆಚ್ಚು ಜಾಗ ಬೇಕಾಗುವ, ಮಳೆ ಬಿಸಿಲು ತಾಗಬಾರದ ಸರಕು",
    te: "ఎక్కువ చోటు పట్టే, ఎండ వాన తగలకూడని సరుకు",
  },
  "Pipes, building material": {
    hi: "पाइप, निर्माण सामग्री",
    ta: "குழாய்கள், கட்டுமானப் பொருட்கள்",
    kn: "ಪೈಪ್‌ಗಳು, ಕಟ್ಟಡ ಸಾಮಗ್ರಿ",
    te: "పైపులు, నిర్మాణ సామగ్రి",
  },
  "Steel, building material": {
    hi: "स्टील, निर्माण सामग्री",
    ta: "எஃகு, கட்டுமானப் பொருட்கள்",
    kn: "ಉಕ್ಕು, ಕಟ್ಟಡ ಸಾಮಗ್ರಿ",
    te: "ఉక్కు, నిర్మాణ సామగ్రి",
  },
  "Heavy bagged and steel loads": {
    hi: "भारी बोरियाँ और स्टील",
    ta: "கனமான மூட்டைகள், எஃகு",
    kn: "ಭಾರವಾದ ಚೀಲಗಳು ಮತ್ತು ಉಕ್ಕು",
    te: "బరువైన బస్తాలు, ఉక్కు",
  },
  "Heavy industrial loads": {
    hi: "भारी औद्योगिक माल",
    ta: "கனமான தொழிற்சாலைச் சரக்கு",
    kn: "ಭಾರವಾದ ಕೈಗಾರಿಕಾ ಸರಕು",
    te: "బరువైన పారిశ్రామిక సరుకు",
  },
  "The heaviest open loads": {
    hi: "सबसे भारी खुला माल",
    ta: "மிகக் கனமான திறந்த சரக்கு",
    kn: "ಅತಿ ಭಾರವಾದ ತೆರೆದ ಸರಕು",
    te: "అత్యంత బరువైన ఓపెన్ లోడ్లు",
  },
  "Machinery, long and heavy cargo": {
    hi: "मशीनें, लंबा और भारी माल",
    ta: "இயந்திரங்கள், நீளமான கனமான சரக்கு",
    kn: "ಯಂತ್ರಗಳು, ಉದ್ದ ಮತ್ತು ಭಾರವಾದ ಸರಕು",
    te: "యంత్రాలు, పొడవైన బరువైన సరుకు",
  },
};

const pick = (names: Record<string, Names>, key: string, locale: Locale) =>
  locale === "en" ? undefined : names[key]?.[locale];

export function cityName(area: { slug: string; name: string }, locale: Locale): string {
  return pick(cities, area.slug, locale) ?? area.name;
}

export function stateName(state: string, locale: Locale): string {
  return pick(states, state, locale) ?? state;
}

/** "Open body 19 ft" word by word; left in English if any word has no translation. */
export function truckName(name: string, locale: Locale): string {
  if (locale === "en") return name;
  const unknown = name.replace(TRUCK_WORD, "").replace(/\b[SM]XL\b|\d+/g, "");
  if (unknown.trim() !== "") return name;
  return name.replace(TRUCK_WORD, (word) => truckWords[word]![locale]);
}

export function goodForText(text: string | null, locale: Locale): string | null {
  return text === null ? null : (pick(goodFor, text, locale) ?? text);
}
