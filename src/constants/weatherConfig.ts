// src/constants/weatherConfig.ts

export const WEATHER_THRESHOLDS = {
  // Llindars de precipitació (mm)
  PRECIPITATION: {
    TRACE: 0.1,    // Mínim per considerar que plou
    LIGHT: 0.5,    // Pluja feble
    MODERATE: 1.5, // Pluja moderada
    HEAVY: 4.0,    // Pluja forta
    INTENSIFY_FACTOR: 1.5 // Factor per considerar que la pluja s'intensifica (AI)
  },

  // FILTRE DE PLUJA TROPICAL (rules/precipitationRules.applyTropicalRainGate, zona a utils/tropicalRainGate.ts).
  // Al tròpic, fora dels models regionals, la sèrie principal de l'app és l'ECMWF IFS 9 km (verificat: best_match
  // idèntic a ecmwf_ifs a les 24 estacions de sota), que "plovisqueja" contínuament: 0,1-0,3 mm/h durant hores fins i
  // tot amb el cel quasi serè. Amb el llindar general (TRACE) la setmana sortia plena de plugim (Natal: 7 de 7 dies).
  // Verificat contra METAR de 24 aeroports tropicals (Brasil, Indonèsia, resta d'Àsia, Àfrica, Carib, Oceania),
  // oct. 2025 - set. 2026, 118 passades de 7 dies per estació passades pel motor de l'app:
  //  - el model pinta pluja al 34-40 % de les hores (dies 1-5) i en plou al 7,7-8 % (biaix 4,3-5,1); a les hores de
  //    0,1 mm plou el 10 % de les vegades (19 % amb ±1 h); amb el cel <= 30 % plou tan poc com a les hores seques;
  //  - la previsió setmanal pintava pluja el 85 % dels dies i en plovia (un sol informe ja compta) el 46 %;
  //  - exigir >= 0,5 mm O cel quasi tapat (> CLOUDS.OVERCAST) puja el CSI horari (±1 h) +0,05 al dia 1 i +0,03 als
  //    dies 3 i 5 (IC 95 % per blocs de dies sense el 0) i, a la setmana, els dies amb icona de pluja passen del 85 %
  //    al 62 %, amb pluja real el 64 % de les vegades (abans el 53 %) i CSI 0,53 -> 0,58. Natal: 87 % -> 51 % dels dies
  //    (en plou el 35 %). Altres regles (només núvol > 60 %, >= 0,3 mm, total diari >= 1-2 mm) quedaven iguals o pitjor.
  // El "plugim" que queda (cel tapat, o >= 0,5 mm) es pinta com a PLUJA: Open-Meteo tria el codi de l'ECMWF només per
  // la quantitat (51 < 0,5 mm, 53 fins a 1 mm, 55 fins a 1,3 mm; per sobre, pluja o ruixat), i a les mateixes 24
  // estacions, quan l'app pintava plugim i plovia, els METAR deien plugim el 5,7 % de les vegades (pluja el 70 %,
  // ruixat o tempesta el 24 %): el mateix 2-6 % que amb qualsevol altra icona. Era el 25 % de les hores amb icona de
  // precipitació.
  // NOMÉS al tròpic (|latitud| <= MAX_ABS_LATITUDE) i sense model regional: fora no s'ha verificat.
  TROPICAL_RAIN: {
    MAX_ABS_LATITUDE: 23.44, // Tròpics de Càncer i Capricorn
    MIN_MM: 0.5              // Sense el cel quasi tapat, per sota d'això no es pinta pluja
  },

  // Cobertura de núvols (%)
  CLOUDS: {
    FEW: 15,       // 0-15%: Serè
    SCATTERED: 45, // 15-45%: Parcialment ennuvolat
    BROKEN: 85,    // 45-85%: Molt ennuvolat
    OVERCAST: 85,  // >85%: Cobert
    STORM_BASE: 60, // Mínim de núvols per considerar tempesta
    // Pluja o plugim amb el cel trencat (núvol efectiu <= SHOWER_MAX) es pinta com a RUIXAT (80-82: sol o lluna amb
    // gotes), no com a núvol amb pluja: la pluja estratiforme i el plugim necessiten una capa contínua; si plou amb
    // clarianes, és convectiva. Mateix llindar que STORM_BASE: per sobre, el CAPE decideix si és tempesta.
    // (Al tròpic, dels informes de precipitació observada a les hores de pluja del model, només el 4-5 % eren plugim.)
    SHOWER_MAX: 60,
    // Dins del codi 2 (45-85 %), a partir d'aquí el cel es pinta com a "molt ennuvolat"
    // (icona Cloudy) i no com a "parcialment ennuvolat" (sol amb núvol). Aprox. 5-6 oktes.
    MOSTLY_CLOUDY: 70,
    // Mínim de núvols BAIXOS (%) perquè una previsió de boira es confirmi (visibilityRules.ts).
    // La boira és un núvol a nivell de terra, i el model la representa com a nuvolositat baixa:
    // amb menys, el senyal de boira és majoritàriament fals. Verificat contra 24 mesos de METAR
    // de 20 aeroports europeus i canaris (350.000 hores model↔METAR, ICON): amb >= 70 % el
    // CSI puja de 0,25 a 0,30, la taxa de falses alarmes baixa de 0,73 a 0,65 i el biaix de
    // 2,7 a 1,9, a canvi de perdre un 8 % de les hores de boira encertades (POD 0,73 -> 0,67).
    // Per què 50 i no 70: amb el camí real de l'app (AROME) a 9 aeroports europeus qualsevol
    // llindar entre 30 i 90 % és estadísticament igual (CSI 0,375; 50 vs 70: +0,002, dins del
    // soroll), però a Girona i Sabadell (2 anys de METAR, 358 hores de boira) el 70 % era pitjor:
    // el 58 % de les hores de boira real tenen < 70 % de núvols baixos al model (boira de
    // radiació poc gruixuda que la capa baixa no veu) i 50 vs 70 dona +0,018 de CSI (IC 95 %
    // [+0,004, +0,036]). Amb només ICON (fora d'AROME) el 70 % encara és ~0,03 de CSI millor.
    FOG_MIN_LOW: 50
  },

  // Humitat i Boira
  HUMIDITY: {
    HIGH: 92,             // Humitat alta (per forçar icona variable)
    // Diferència màxima T − Td (°C) perquè una previsió de boira es confirmi
    // (visibilityRules.ts). Verificat contra 200.000 METAR d'un any (11 aeroports
    // de la zona AROME): amb visibilitat < 1 km, T−Td té mediana 0 °C i P97 = 1 °C, i
    // amb T−Td ≥ 1,5 °C hi ha 0 casos de boira en 65.000 informes. Contra 272 hores
    // de boira observada (12 nov–29 des 2025, ±1 h): exigir T−Td ≤ 0,5 °C sobre el
    // senyal de boira del model fa passar el FAR de 78 % a 55 % i el biaix de 4,3 a
    // 1,6 (CSI 0,21 → 0,38). 0,4 és pràcticament igual; més enllà de 0,7 es perd
    // gairebé tot el guany.
    FOG_MAX_SPREAD: 0.5
  },

  // Inestabilitat (J/kg)
  CAPE: {
    // Per sota, l'energia convectiva és negligible i l'etiqueta és "Estable". Entre WEAK i MIN_STORM l'aire és feblement
    // inestable, no estable: la mateixa verificació de la regla de tempesta (stormRules.ts) troba trons observats amb
    // CAPE de 800 J/kg, i baixar MIN_STORM a 800 milloraria el CSI. Abans tot aquest tram es pintava "Estable" en verd.
    WEAK: 100,
    MIN_STORM: 1200,   // Mínim per risc de tempesta
    HIGH_STORM: 2000,  // Risc sever o tempesta seca
    EXTREME: 3000      // Situació perillosa
  },

  // Cisallament del vent en capa profunda (km/h): diferència vectorial entre el vent a 10 m i a 500 hPa (~5,5 km), el
  // substitut habitual del cisallament 0–6 km. NO diu si hi haurà tempesta (això ho decideix la regla de CAPE, verificada
  // a stormRules.ts) sinó com s'organitzaria si n'hi ha: < 10 m/s tempestes aïllades i de vida curta; 10–20 m/s
  // multicèl·lules i sistemes organitzats; >= 20 m/s supercèl·lules possibles (llindars de la literatura operativa:
  // Weisman i Klemp 1982, Thompson et al. 2003, ESSL). No verificat localment: en un any, 30 aeroports només registren
  // 22 hores de calamarsa als METAR, massa poques per mesurar un senyal de severitat.
  SHEAR: {
    MODERATE: 36, // 10 m/s
    STRONG: 72    // 20 m/s
  },

  // Tendència baromètrica (hPa / 3h) — terminologia real dels butlletins marítims
  // (Met Office i similars): "lentament" / "" / "ràpidament" / "molt ràpidament".
  // >3 hPa/3h és el llindar operatiu clàssic que anuncia un front pertorbat en 6-12h.
  PRESSURE: {
    STABLE: 0.1,      // Per sota, es considera "estable" (soroll de mesura)
    SLOW: 1.5,        // 0.1-1.5: lentament
    MODERATE: 3.5,    // 1.6-3.5: sense qualificatiu ("pujant/baixant")
    RAPID: 6.0        // 3.6-6.0: ràpidament; >6.0: molt ràpidament
  },

  // Confort del punt de rosada (°C) — escala del NWS (National Weather Service):
  // ≤55°F (≈12.8°C) sec/còmode, 55-65°F (≈12.8-18.3°C) enganxós, >65°F (≈18.3°C) opressiu.
  // El llindar de "molt opressiu" (>24°C) és àmpliament citat en fonts secundàries, no d'una
  // taula NWS única — es documenta com a tal, no com a llindar oficial estricte.
  DEW_POINT: {
    DRY: 10,          // Per sota: sec
    COMFORTABLE: 13,  // 10-13: còmode
    STICKY: 18,       // 13-18: humit / enganxós
    OPPRESSIVE: 24    // 18-24: opressiu; per sobre: molt opressiu
  },

  // Vent (km/h)
  WIND: {
    LIGHT: 20,     // < 20 km/h
    MODERATE: 40,  // 20-40 km/h
    STRONG: 60,    // 40-60 km/h
    EXTREME: 90    // > 90 km/h
  },

  // Què destaca a la pestanya Detall (utils/detailHighlights.ts): els límits que no surten d'un altre bloc. La resta: UV >= 3
  // (OMS), aire «dolent» o pitjor (isAqiAlertLevel), PRESSURE.MODERATE, DEW_POINT.OPPRESSIVE, CAPE.MIN_STORM i boira
  // confirmada. Un límit que se supera gairebé cada dia no destaca res, i per això dos són més alts del que semblaria
  // natural (mesurat el 24/12/2026):
  // - Aire: a Barcelona, un any de CAMS hora a hora, l'índex europeu passa de 40 («moderada») el 64 % de les hores i el
  //   96 % dels dies; de 60 («dolenta»), l'11 % de les hores. A París, 46 % i 6 %; a Milà, 77 % i 32 %.
  // - Punt de rosada: a la costa catalana (estacions XEMA, juliol i agost de 2026) arriba a 18° («opressiu») entre el 58 % i
  //   el 92 % del temps; a 24° («molt opressiu»), el 3 % a Girona, el 16 % al Raval i el 34 % a l'Aldea.
  DETAIL_HIGHLIGHT: {
    WIND: 51,              // km/h, vent o ratxes: força 7 de Beaufort, «vent fort» (utils/beaufort.ts)
    SNOW_ABOVE_PLACE: 500  // m: la cota de neu a menys d'aquesta distància per sobre del lloc
  },

  // Temperatures (ºC) - NOU BLOC PER EVITAR L'ERROR
  TEMP: {
    FREEZING: 0,     // Gelada
    COLD: 10,        // Fred
    // Suau a partir de 15 °C de sensació tèrmica; per sota, «fresc». Abans 18: amb 20 °C i 17 °C de sensació, el resum
    // provisional deia «Ambient fresc. Jaqueta lleugera recomanada» (auditoria d'UX, segona volta, N2).
    MILD: 15,
    WARM: 25,        // Càlid
    HOT: 30,         // Calor
    EXTREME_HEAT: 35 // Calor extrema
  },

  // Alertes generals - NOU BLOC
  ALERTS: {
    CAPE_STORM: 1500,     // Llindar per alerta de tempesta
    PRECIP_SUM_HIGH: 20,  // mm acumulats per alerta de pluja
    UV_HIGH: 6,           // Índex UV alt
    UV_EXTREME: 10,       // Índex UV extrem
    AQI_BAD: 60           // Qualitat aire dolenta
  },

  // Neu i Fred
  SNOW: {
    TEMP_SNOW: 1,      // Temperatura aire <= 1ºC -> Neu segura
    TEMP_MIX: 4,       // Temperatura aire <= 4ºC -> Possible aiguaneu
    // Metres per sota de la cota 0 on pot nevar (cota de neu = cota de gel − 300 m). Verificat, hivern 2025-26 (nov.–mar.),
    // 30 aeroports europeus, previsió de curt termini de la sèrie de l'app contra el tipus de precipitació dels METAR (13.438
    // hores de precipitació, 1.015 de neu o aiguaneu):
    //  - 300 m és el millor marge fix, tant per a la cota sola (CSI 0,676; 250 m 0,651, 350 m 0,674) com dins de la regla de
    //    neu de l'app (CSI 0,697; 200 m 0,672, 400 m 0,667);
    //  - fer-lo dependre de la humitat de superfície (aire sec → cota més baixa pel refredament per evaporació:
    //    300 + k·(100 − HR)) sempre ho empitjora (k = 5: 0,669; k = 10: 0,620). Prop de la cota, l'HR de superfície gairebé
    //    no separa la neu de la pluja (mediana 90 % contra 88 %): el que compta és l'aire de sobre, que la superfície no veu.
    // Reconfirmat al Pirineu (XEMA, cinc hiverns, des. 2026) amb la isoterma de la zona de l'AROME HD, que és la mitjana
    // d'ICON i GFS: el marge triat deixant fora cada hivern queda a 250-400 m segons la veritat (vegeu freezingLevelBlend.ts).
    // A Suïssa (SwissMetNet, 138 estacions, dos hiverns) el millor marge fix és 250 m al terreny obert i al cim, i 350-500 m
    // a les valls; un marge per fondària de vall no aguanta d'un hivern a l'altre, i es queda el de 300 m. A Àustria (GeoSphere,
    // 186 estacions, dos hiverns) passa el mateix: 400 m o el marge de vall hi guanyen a les valls, però canvien de signe
    // segons l'hivern i la veritat.
    FREEZING_BUFFER: 300
  },

  // Visibilitat (m). POOR/GOOD ja eren usats per visibilityRules.ts/weatherLogic.ts per
  // determinar el codi de temps (boira); FOG/HAZE afegits per a les 4 bandes visuals que ja
  // pintava VisibilityWidget.tsx (ara centralitzades perquè el giny i el modal de detall no
  // puguin desincronitzar-se). GOOD es comparteix entre tots dos usos (10000m).
  VISIBILITY: {
    POOR: 1000,  // Menys d'1km es considera boira si no plou (visibilityRules.ts)
    FOG: 2000,   // Per sota: boira (VisibilityWidget/Modal)
    HAZE: 5000,  // 2000-5000: calitja
    GOOD: 10000
  },

  // Pols en suspensió / partícules (CAMS, via l'API de Qualitat de l'Aire d'Open-Meteo), µg/m³.
  // AVÍS D'AEROSOLS, no una previsió de visibilitat. Contra 24 mesos de METAR de 20 aeroports:
  //  - la visibilitat del model meteorològic NO veu la calitja d'aerosols (a les hores amb HZ
  //    observat el 95 % tenien >= 10 km al model, i ICON no en dona cap a Canàries);
  //  - la pols del CAMS sí que puja molt a les hores amb HZ (Canàries: mediana 438 µg/m³ contra
  //    un P90 de 46 de la resta), però com a predictor de visibilitat és fluix: amb aquesta regla
  //    (aire sec) només el 13 % de les hores tenen visibilitat observada < 10 km (4 % < 5 km).
  // Per això només s'usa per avisar que hi ha molta pols a l'aire (cel enterbolit, salut), mai per
  // dir que la visibilitat és baixa. Amb aquests llindars salta el ~5 % de les hores a Canàries i
  // gairebé mai a la resta d'Europa. El llindar d'humitat deixa fora la boirina humida.
  AEROSOL: {
    DUST_MIN: 100,     // pols (dust) >= 100 µg/m³ -> avís de calima
    PM10_MIN: 150,     // PM10 >= 150 µg/m³ (EAQI "extremadament dolenta") sense pols -> avís de partícules
    MAX_HUMIDITY: 75   // HR < 75 %: aire sec (≈ deliqüescència del NaCl); per sobre és boirina, no aerosol sec
  },

  // Configuració per defecte de l'UI
  DEFAULTS: {
    MAX_DISPLAY_SNOW_LEVEL: 3500, // Només mostrem cota neu si és inferior a això
  }
} as const;