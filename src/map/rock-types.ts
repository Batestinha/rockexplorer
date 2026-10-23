// Shared display taxonomy, derived from Rockdev taxonomy 2026-09-29.1.
// Domain classification remains with the producer; consumer parity is checked in Rockdev tests.
export interface RockTypeTaxon {id:string;name:string;portuguese:string;children?:readonly RockTypeTaxon[];color?:string;aliases?:readonly string[]}
export const ROCK_TYPE_TREE:readonly RockTypeTaxon[]=[
  {
    "id": "sedimentary",
    "name": "Sedimentary",
    "portuguese": "Sedimentares",
    "children": [
      {
        "id": "anhydrite",
        "name": "Anhydrite",
        "portuguese": "Anidrite",
        "aliases": [],
        "color": "#936c32"
      },
      {
        "id": "arkose",
        "name": "Arkose",
        "portuguese": "Arcose",
        "aliases": [
          "arenito arcósico",
          "arkosic sandstone"
        ],
        "color": "#a67a38"
      },
      {
        "id": "calcarenite",
        "name": "Calcarenite",
        "portuguese": "Calcarenito",
        "aliases": [],
        "color": "#b8873e"
      },
      {
        "id": "calcareous_tufa",
        "name": "Calcareous tufa",
        "portuguese": "Tufo calcário",
        "aliases": [],
        "color": "#ca9544"
      },
      {
        "id": "calcirudite",
        "name": "Calcirudite",
        "portuguese": "Calcirrudito",
        "aliases": [],
        "color": "#dda24a"
      },
      {
        "id": "chalk",
        "name": "Chalk",
        "portuguese": "Cré",
        "aliases": [],
        "color": "#936c32"
      },
      {
        "id": "chert",
        "name": "Chert / flint",
        "portuguese": "Sílex",
        "aliases": [
          "flint"
        ],
        "color": "#a67a38"
      },
      {
        "id": "conglomerate",
        "name": "Conglomerate",
        "portuguese": "Conglomerado",
        "aliases": [],
        "color": "#b8873e"
      },
      {
        "id": "coquina",
        "name": "Coquina",
        "portuguese": "Calcário conquífero",
        "aliases": [],
        "color": "#ca9544"
      },
      {
        "id": "dolostone",
        "name": "Dolostone",
        "portuguese": "Dolomito",
        "aliases": [
          "dolomite rock",
          "rocha dolomítica"
        ],
        "color": "#dda24a"
      },
      {
        "id": "greywacke",
        "name": "Greywacke",
        "portuguese": "Grauvaque",
        "aliases": [
          "graywacke"
        ],
        "color": "#936c32"
      },
      {
        "id": "gypsum",
        "name": "Gypsum",
        "portuguese": "Gesso",
        "aliases": [],
        "color": "#a67a38"
      },
      {
        "id": "ironstone",
        "name": "Hard ironstone",
        "portuguese": "Rocha ferruginosa",
        "aliases": [
          "ironstone"
        ],
        "color": "#b8873e"
      },
      {
        "id": "lignite",
        "name": "Lignite / coal-rich rock",
        "portuguese": "Lignito / rocha carbonosa",
        "aliases": [
          "lignite",
          "coal-rich rock",
          "lignito"
        ],
        "color": "#ca9544"
      },
      {
        "id": "limestone",
        "name": "Limestone",
        "portuguese": "Calcário",
        "aliases": [],
        "color": "#dda24a"
      },
      {
        "id": "marl",
        "name": "Marl",
        "portuguese": "Marga",
        "aliases": [],
        "color": "#936c32"
      },
      {
        "id": "mudstone",
        "name": "Mudstone / claystone / argillite",
        "portuguese": "Argilito",
        "aliases": [
          "claystone",
          "argillite"
        ],
        "color": "#a67a38"
      },
      {
        "id": "rock_salt",
        "name": "Rock salt",
        "portuguese": "Sal-gema",
        "aliases": [
          "halite"
        ],
        "color": "#b8873e"
      },
      {
        "id": "sandstone",
        "name": "Sandstone / gritstone",
        "portuguese": "Arenito",
        "aliases": [
          "gritstone"
        ],
        "color": "#ca9544"
      },
      {
        "id": "sedimentary_breccia",
        "name": "Sedimentary breccia",
        "portuguese": "Brecha sedimentar",
        "aliases": [],
        "color": "#dda24a"
      },
      {
        "id": "shale",
        "name": "Shale",
        "portuguese": "Folhelho",
        "aliases": [],
        "color": "#936c32"
      },
      {
        "id": "siltstone",
        "name": "Siltstone",
        "portuguese": "Siltito",
        "aliases": [],
        "color": "#a67a38"
      },
      {
        "id": "travertine",
        "name": "Travertine",
        "portuguese": "Travertino",
        "aliases": [],
        "color": "#b8873e"
      },
      {
        "id": "unspecified_sedimentary",
        "name": "Unspecified",
        "portuguese": "Não especificado",
        "aliases": [],
        "color": "#b8873e"
      }
    ]
  },
  {
    "id": "igneous",
    "name": "Igneous",
    "portuguese": "Ígneas / magmáticas",
    "children": [
      {
        "id": "plutonic",
        "name": "Plutonic",
        "portuguese": "Plutónicas",
        "children": [
          {
            "id": "anorthosite",
            "name": "Anorthosite",
            "portuguese": "Anortosito",
            "aliases": [],
            "color": "#83373c"
          },
          {
            "id": "diorite",
            "name": "Diorite",
            "portuguese": "Diorito",
            "aliases": [
              "quartz diorite"
            ],
            "color": "#943e44"
          },
          {
            "id": "dunite",
            "name": "Dunite",
            "portuguese": "Dunito",
            "aliases": [],
            "color": "#a4454b"
          },
          {
            "id": "gabbro",
            "name": "Gabbro",
            "portuguese": "Gabro",
            "aliases": [],
            "color": "#b44c53"
          },
          {
            "id": "granite",
            "name": "Granite",
            "portuguese": "Granito",
            "aliases": [],
            "color": "#c5535a"
          },
          {
            "id": "granodiorite",
            "name": "Granodiorite",
            "portuguese": "Granodiorito",
            "aliases": [],
            "color": "#83373c"
          },
          {
            "id": "monzonite",
            "name": "Monzonite",
            "portuguese": "Monzonito",
            "aliases": [],
            "color": "#943e44"
          },
          {
            "id": "norite",
            "name": "Norite",
            "portuguese": "Norito",
            "aliases": [],
            "color": "#a4454b"
          },
          {
            "id": "peridotite",
            "name": "Peridotite",
            "portuguese": "Peridotito",
            "aliases": [],
            "color": "#b44c53"
          },
          {
            "id": "pyroxenite",
            "name": "Pyroxenite",
            "portuguese": "Piroxenito",
            "aliases": [],
            "color": "#c5535a"
          },
          {
            "id": "syenite",
            "name": "Syenite",
            "portuguese": "Sienito",
            "aliases": [],
            "color": "#83373c"
          },
          {
            "id": "tonalite",
            "name": "Tonalite",
            "portuguese": "Tonalito",
            "aliases": [],
            "color": "#943e44"
          },
          {
            "id": "unspecified_plutonic",
            "name": "Unspecified",
            "portuguese": "Não especificado",
            "aliases": [],
            "color": "#a4454b"
          }
        ]
      },
      {
        "id": "volcanic",
        "name": "Volcanic",
        "portuguese": "Vulcânicas",
        "children": [
          {
            "id": "agglomerate",
            "name": "Agglomerate",
            "portuguese": "Aglomerado vulcânico",
            "aliases": [],
            "color": "#a65a43"
          },
          {
            "id": "andesite",
            "name": "Andesite",
            "portuguese": "Andesito",
            "aliases": [],
            "color": "#ba654c"
          },
          {
            "id": "basalt",
            "name": "Basalt",
            "portuguese": "Basalto",
            "aliases": [],
            "color": "#cf7054"
          },
          {
            "id": "tuff",
            "name": "Consolidated tuff",
            "portuguese": "Tufo consolidado",
            "aliases": [
              "tufo",
              "tuff"
            ],
            "color": "#e47b5c"
          },
          {
            "id": "dacite",
            "name": "Dacite",
            "portuguese": "Dacito",
            "aliases": [],
            "color": "#f88665"
          },
          {
            "id": "obsidian",
            "name": "Obsidian / volcanic glass",
            "portuguese": "Obsidiana / vidro vulcânico",
            "aliases": [
              "volcanic glass",
              "vidro vulcânico",
              "obsidiana"
            ],
            "color": "#a65a43"
          },
          {
            "id": "phonolite",
            "name": "Phonolite",
            "portuguese": "Fonólito",
            "aliases": [],
            "color": "#ba654c"
          },
          {
            "id": "rhyolite",
            "name": "Rhyolite",
            "portuguese": "Riolito",
            "aliases": [],
            "color": "#cf7054"
          },
          {
            "id": "trachyte",
            "name": "Trachyte",
            "portuguese": "Traquito",
            "aliases": [],
            "color": "#e47b5c"
          },
          {
            "id": "vesicular_lava",
            "name": "Vesicular / scoriaceous lava",
            "portuguese": "Lava vesicular / escoriácea",
            "aliases": [
              "vesicular lava",
              "scoriaceous lava",
              "lava vesicular",
              "lava escoriácea"
            ],
            "color": "#f88665"
          },
          {
            "id": "volcanic_breccia",
            "name": "Volcanic breccia",
            "portuguese": "Brecha vulcânica",
            "aliases": [],
            "color": "#a65a43"
          },
          {
            "id": "welded_tuff",
            "name": "Welded tuff / ignimbrite",
            "portuguese": "Tufo soldado / ignimbrito",
            "aliases": [
              "welded ignimbrite",
              "tufo soldado",
              "ignimbrito soldado"
            ],
            "color": "#ba654c"
          },
          {
            "id": "unspecified_volcanic",
            "name": "Unspecified",
            "portuguese": "Não especificado",
            "aliases": [],
            "color": "#cf7054"
          }
        ]
      },
      {
        "id": "subvolcanic",
        "name": "Subvolcanic / vein rocks",
        "portuguese": "Subvulcânicas / filonianas",
        "children": [
          {
            "id": "aplite",
            "name": "Aplite",
            "portuguese": "Aplito",
            "aliases": [],
            "color": "#944f2a"
          },
          {
            "id": "dolerite",
            "name": "Dolerite / diabase",
            "portuguese": "Dolerito / diabásio",
            "aliases": [
              "diabase",
              "diabásio",
              "dolerito"
            ],
            "color": "#a75930"
          },
          {
            "id": "pegmatite",
            "name": "Pegmatite",
            "portuguese": "Pegmatito",
            "aliases": [],
            "color": "#b96335"
          },
          {
            "id": "unspecified_subvolcanic",
            "name": "Unspecified",
            "portuguese": "Não especificado",
            "aliases": [],
            "color": "#b96335"
          }
        ]
      },
      {
        "id": "unspecified_igneous",
        "name": "Unspecified",
        "portuguese": "Não especificado",
        "color": "#a4454b"
      }
    ]
  },
  {
    "id": "metamorphic",
    "name": "Metamorphic",
    "portuguese": "Metamórficas",
    "children": [
      {
        "id": "amphibolite",
        "name": "Amphibolite",
        "portuguese": "Anfibolito",
        "aliases": [],
        "color": "#525380"
      },
      {
        "id": "eclogite",
        "name": "Eclogite",
        "portuguese": "Eclogito",
        "aliases": [],
        "color": "#5c5e90"
      },
      {
        "id": "gneiss",
        "name": "Gneiss",
        "portuguese": "Gnaisse",
        "aliases": [],
        "color": "#6668a0"
      },
      {
        "id": "granulite",
        "name": "Granulite",
        "portuguese": "Granulito",
        "aliases": [],
        "color": "#7072b0"
      },
      {
        "id": "hornfels",
        "name": "Hornfels",
        "portuguese": "Corneana",
        "aliases": [],
        "color": "#7a7dc0"
      },
      {
        "id": "marble",
        "name": "Marble",
        "portuguese": "Mármore",
        "aliases": [],
        "color": "#525380"
      },
      {
        "id": "metabreccia",
        "name": "Metabreccia",
        "portuguese": "Metabrecha",
        "aliases": [],
        "color": "#5c5e90"
      },
      {
        "id": "metaconglomerate",
        "name": "Metaconglomerate",
        "portuguese": "Metaconglomerado",
        "aliases": [],
        "color": "#6668a0"
      },
      {
        "id": "metagreywacke",
        "name": "Metagreywacke",
        "portuguese": "Metagrauvaque",
        "aliases": [],
        "color": "#7072b0"
      },
      {
        "id": "metasandstone",
        "name": "Metasandstone",
        "portuguese": "Metarenito",
        "aliases": [],
        "color": "#7a7dc0"
      },
      {
        "id": "migmatite",
        "name": "Migmatite",
        "portuguese": "Migmatito",
        "aliases": [],
        "color": "#525380"
      },
      {
        "id": "phyllite",
        "name": "Phyllite",
        "portuguese": "Filito",
        "aliases": [],
        "color": "#5c5e90"
      },
      {
        "id": "quartzite",
        "name": "Quartzite",
        "portuguese": "Quartzito",
        "aliases": [],
        "color": "#6668a0"
      },
      {
        "id": "schist",
        "name": "Schist",
        "portuguese": "Xisto",
        "aliases": [],
        "color": "#7072b0"
      },
      {
        "id": "serpentinite",
        "name": "Serpentinite",
        "portuguese": "Serpentinito",
        "aliases": [],
        "color": "#7a7dc0"
      },
      {
        "id": "slate",
        "name": "Slate",
        "portuguese": "Ardósia",
        "aliases": [],
        "color": "#525380"
      },
      {
        "id": "unspecified_metamorphic",
        "name": "Unspecified",
        "portuguese": "Não especificado",
        "aliases": [],
        "color": "#6668a0"
      }
    ]
  },
  {
    "id": "other",
    "name": "Other rocks",
    "portuguese": "Outras rochas",
    "children": [
      {
        "id": "calcrete",
        "name": "Calcrete",
        "portuguese": "Calcrete",
        "aliases": [],
        "color": "#56685b"
      },
      {
        "id": "ferricrete",
        "name": "Ferricrete",
        "portuguese": "Ferricrete",
        "aliases": [],
        "color": "#607567"
      },
      {
        "id": "jasper",
        "name": "Jasper",
        "portuguese": "Jaspe",
        "aliases": [],
        "color": "#6b8272"
      },
      {
        "id": "vein_quartz",
        "name": "Massive vein quartz",
        "portuguese": "Quartzo filoniano",
        "aliases": [
          "vein quartz"
        ],
        "color": "#768f7d"
      },
      {
        "id": "silcrete",
        "name": "Silcrete",
        "portuguese": "Silcrete",
        "aliases": [],
        "color": "#809c89"
      },
      {
        "id": "unspecified_other",
        "name": "Unspecified",
        "portuguese": "Não especificado",
        "aliases": [],
        "color": "#6b8272"
      }
    ]
  },
  {
    "id": "unclassified",
    "name": "Unclassified geology / deposits",
    "portuguese": "Geologia não classificada / depósitos",
    "color": "#969b99"
  }
];
export function rockTypeLeaves(taxon:RockTypeTaxon):RockTypeTaxon[]{return taxon.children?taxon.children.flatMap(rockTypeLeaves):[taxon];}
export const ROCK_TYPE_LEAVES=ROCK_TYPE_TREE.flatMap(rockTypeLeaves);
export const DEFAULT_ROCK_TYPE_SELECTION=ROCK_TYPE_LEAVES.filter(leaf=>leaf.id!=='unclassified').map(leaf=>leaf.id);
export function toggleRockType(selection:readonly string[],taxon:RockTypeTaxon,checked:boolean):string[]{const next=new Set(selection);for(const leaf of rockTypeLeaves(taxon))checked?next.add(leaf.id):next.delete(leaf.id);return ROCK_TYPE_LEAVES.filter(leaf=>next.has(leaf.id)).map(leaf=>leaf.id);}
