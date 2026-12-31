// SPDX-License-Identifier: AGPL-3.0-only
// The exercises and programmes that every bank starts with. Read by the server
// (api.mjs) and by the page. Raise `v` when an exercise's text changes: passes
// already logged keep the text they were done with.

/** The categories to choose between; a bank can add its own. */
export const CATEGORIES = [
  "Uppvärmning",
  "Ben",
  "Bål",
  "Överkropp",
  "Spänst och snabbhet",
  "Kondition",
  "Balans",
  "Rörlighet",
];

const e = (id, name, category, text, v = 1) => ({ id: "c-" + id, v, name, category, text });

export const EXERCISES = [
  e(
    "jogga",
    "Lätt jogg",
    "Uppvärmning",
    "Jogga i lugn takt, så att du kan prata samtidigt.\n\nInomhus går det bra att jogga på stället.",
  ),
  e(
    "hopprep",
    "Hopprep",
    "Uppvärmning",
    "Hoppa lågt och mjukt på främre delen av foten.\n\n- Armbågarna nära kroppen\n- Snurra repet med handlederna\n\n**Lättare:** hoppa utan rep.",
  ),
  e(
    "armcirklar",
    "Armcirklar",
    "Uppvärmning",
    "Stå upprätt med armarna rakt ut åt sidorna. Gör små cirklar som blir större och större. Byt håll efter halva tiden.",
  ),
  e(
    "hoga-knan",
    "Höga knän",
    "Uppvärmning",
    "Spring på stället och lyft knäna till höfthöjd.\n\n- Håll ryggen rak\n- Låt armarna arbeta med",
  ),
  e(
    "knaboj",
    "Knäböj",
    "Ben",
    "1. Stå med fötterna axelbrett och tårna lite utåt.\n2. Sätt dig bakåt och nedåt som på en stol.\n3. Pressa dig upp med hela foten i golvet.\n\n- Knäna pekar åt samma håll som tårna\n- Ryggen är rak\n\n**Lättare:** sätt dig ner på en stol och res dig igen.",
  ),
  e(
    "utfall",
    "Utfall",
    "Ben",
    "Ta ett långt steg framåt och sänk bakre knät mot golvet. Tryck ifrån och kom tillbaka. Byt ben varje gång.\n\nRäkna antalet **per ben**.",
  ),
  e(
    "hoftlyft",
    "Höftlyft",
    "Ben",
    "Ligg på rygg med böjda knän och fötterna i golvet. Lyft höften tills kroppen är rak från axlar till knän. Håll en sekund och sänk långsamt.\n\n**Svårare:** ett ben i taget.",
  ),
  e(
    "tahavningar",
    "Tåhävningar",
    "Ben",
    "Stå på tå, håll en sekund och sänk långsamt. Ta stöd mot en vägg om du behöver.\n\n**Svårare:** stå på kanten av ett trappsteg, eller på ett ben.",
  ),
  e(
    "jagarvila",
    "Jägarvila",
    "Ben",
    "Luta ryggen mot en vägg och sjunk ner tills knäna är böjda ungefär som på en stol. Håll kvar och andas lugnt.\n\n**Lättare:** sitt lite högre upp.",
  ),
  e(
    "plankan",
    "Plankan",
    "Bål",
    "Stå på underarmar och tår med kroppen i en rak linje.\n\n- Spänn magen och rumpan\n- Titta ner i golvet\n- Sluta när höften börjar sjunka\n\n**Lättare:** stå på knäna.",
  ),
  e(
    "sidoplankan",
    "Sidoplankan",
    "Bål",
    "Ligg på sidan med armbågen under axeln. Lyft höften så att kroppen blir rak. Byt sida.\n\nRäkna tiden **per sida**.\n\n**Lättare:** ha det undre knät i golvet.",
  ),
  e(
    "situps",
    "Situps",
    "Bål",
    "Ligg på rygg med böjda knän. Rulla upp lugnt och sänk långsamt.\n\nHa händerna på bröstet, så drar du inte i nacken.",
  ),
  e(
    "fagelhunden",
    "Fågelhunden",
    "Bål",
    "Stå på händer och knän. Sträck ut höger arm och vänster ben samtidigt, håll två sekunder och byt.\n\nHöften ska vara stilla. Räkna antalet **per sida**.",
  ),
  e(
    "rygglyft",
    "Rygglyft",
    "Bål",
    "Ligg på mage med armarna längs sidorna. Lyft bröstet en bit från golvet, håll en sekund och sänk. Titta ner i golvet hela tiden.",
  ),
  e(
    "armhavningar",
    "Armhävningar",
    "Överkropp",
    "Händerna lite bredare än axlarna och kroppen rak som en planka. Sänk bröstet mot golvet och pressa upp.\n\n**Lättare:** på knäna, eller med händerna mot en bänk.",
  ),
  e(
    "dips",
    "Dips mot bänk",
    "Överkropp",
    "Sätt händerna på en stadig bänk bakom dig. Böj armarna så att du sänker kroppen och pressa upp igen.\n\nGå inte längre ner än att axlarna känns bra.",
  ),
  e(
    "rodd",
    "Rodd med hantel",
    "Överkropp",
    "Stöd ena handen och knät på en bänk. Dra hanteln mot höften och sänk långsamt. Byt sida.\n\n- Ryggen är rak\n- Välj en vikt som du orkar med bra teknik\n\nRäkna antalet **per arm**.",
  ),
  e(
    "axelpress",
    "Axelpress med hantlar",
    "Överkropp",
    "Håll hantlarna vid axlarna och pressa dem rakt upp. Sänk långsamt.\n\nSpänn magen så att du inte svankar. Börja med lätta hantlar.",
  ),
  e(
    "upphopp",
    "Upphopp",
    "Spänst och snabbhet",
    "Böj knäna och hoppa så högt du kan. Landa mjukt med böjda knän och stå stilla innan du hoppar igen.",
  ),
  e(
    "skridskohopp",
    "Skridskohopp",
    "Spänst och snabbhet",
    "Hoppa i sidled från ett ben till det andra. Landa mjukt och håll balansen en sekund.\n\nRäkna antalet **per ben**.",
  ),
  e(
    "sprint",
    "Korta sprinter",
    "Spänst och snabbhet",
    "Spring 20 meter så snabbt du kan. Gå tillbaka och vila tills du är pigg igen.\n\nVärm alltid upp först.",
  ),
  e(
    "intervaller",
    "Intervaller",
    "Kondition",
    "Spring eller cykla snabbt en minut. Ta det sedan lugnt en minut. Det är **en** omgång.",
  ),
  e(
    "burpees",
    "Burpees",
    "Kondition",
    "1. Sätt händerna i golvet.\n2. Hoppa bak med fötterna till en planka.\n3. Hoppa fram igen.\n4. Res dig och gör ett upphopp.\n\n**Lättare:** kliv i stället för att hoppa.",
  ),
  e(
    "ett-ben",
    "Stå på ett ben",
    "Balans",
    "Stå på ett ben med knät lätt böjt. Byt ben.\n\nRäkna tiden **per ben**.\n\n**Svårare:** blunda, eller kasta en boll mot en vägg.",
  ),
  e(
    "marklyft-ett-ben",
    "Vågen",
    "Balans",
    "Stå på ett ben. Luta överkroppen framåt och låt andra benet gå rakt bakåt, som en gungbräda. Kom långsamt tillbaka.\n\nRäkna antalet **per ben**.",
  ),
  e(
    "hoftbojare",
    "Töj höftens framsida",
    "Rörlighet",
    "Stå på ena knät med andra foten framför dig. Skjut höften framåt tills det stramar på framsidan. Byt sida.\n\nDet ska strama men inte göra ont.",
  ),
  e(
    "baksida-lar",
    "Töj lårets baksida",
    "Rörlighet",
    "Sätt hälen på något lågt med benet nästan rakt. Fäll dig framåt med rak rygg. Byt ben.\n\nDet ska strama men inte göra ont.",
  ),
  e(
    "katten",
    "Katten",
    "Rörlighet",
    "Stå på händer och knän. Skjut upp ryggen som en katt och svanka sedan lugnt. Andas ut när du skjuter upp.",
  ),
];

const i = (exercise, sets, amount) => ({ exercise: "c-" + exercise, sets, amount });

/** Chosen programmes are copied to the bank, where they can be changed. */
export const PROGRAMS = [
  {
    id: "p-kom-igang",
    name: "Kom igång hemma",
    text: "Ett kort pass för hela kroppen, utan redskap. Vila en minut mellan omgångarna.",
    items: [
      i("jogga", 1, "3 min"),
      i("knaboj", 2, "10"),
      i("armhavningar", 2, "6"),
      i("plankan", 2, "20 s"),
      i("hoftlyft", 2, "10"),
    ],
  },
  {
    id: "p-ben-bal",
    name: "Ben och bål",
    text: "För dig som har tränat ett tag. Vila en minut mellan omgångarna.",
    items: [
      i("hopprep", 1, "3 min"),
      i("knaboj", 3, "12"),
      i("utfall", 3, "8 per ben"),
      i("tahavningar", 3, "15"),
      i("sidoplankan", 3, "20 s per sida"),
      i("fagelhunden", 2, "8 per sida"),
    ],
  },
  {
    id: "p-overkropp",
    name: "Överkropp med hantlar",
    text: "Välj vikter som du orkar lyfta med bra teknik hela vägen.",
    items: [
      i("armcirklar", 1, "1 min"),
      i("armhavningar", 3, "8"),
      i("rodd", 3, "10 per arm"),
      i("axelpress", 3, "10"),
      i("dips", 2, "8"),
      i("plankan", 2, "30 s"),
    ],
  },
  {
    id: "p-spanst",
    name: "Spänst och snabbhet",
    text: "Gör passet när du är utvilad och vila ordentligt mellan omgångarna.",
    items: [
      i("jogga", 1, "5 min"),
      i("hoga-knan", 2, "20 s"),
      i("upphopp", 3, "6"),
      i("skridskohopp", 3, "6 per ben"),
      i("sprint", 5, "20 m"),
    ],
  },
  {
    id: "p-kondition",
    name: "Kort konditionspass",
    text: "Ungefär 20 minuter. Ta det lugnare om du inte orkar prata alls.",
    items: [
      i("jogga", 1, "5 min"),
      i("intervaller", 6, "1 min"),
      i("burpees", 2, "6"),
      i("baksida-lar", 1, "30 s per ben"),
    ],
  },
  {
    id: "p-rorlighet",
    name: "Rörlighet och balans",
    text: "Ett lugnt pass som passar bra dagen efter en match.",
    items: [
      i("katten", 2, "8"),
      i("ett-ben", 2, "30 s per ben"),
      i("marklyft-ett-ben", 2, "6 per ben"),
      i("hoftbojare", 2, "30 s per sida"),
      i("baksida-lar", 2, "30 s per ben"),
    ],
  },
];
