// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from "zod";
/** Discovery priors, never a statement of climbing safety or a geological veto. */
export const LithologyTreatmentSchema = z.enum(["GENERALLY_VIABLE", "CONDITIONAL", "GENERALLY_POOR"]);

type Treatment = z.infer<typeof LithologyTreatmentSchema>;

export interface LithologyReference {
  id: string; name: string; portuguese: string; aliases: readonly string[];
  treatment: Treatment; considerations: string;
}

const rock = (id: string, name: string, portuguese: string, treatment: Treatment,
  considerations: string, aliases: string[] = []): LithologyReference =>
  ({ id, name, portuguese, aliases, treatment, considerations });

const viable = "GENERALLY_VIABLE", conditional = "CONDITIONAL", poor = "GENERALLY_POOR";

export const ROCKDEV_LITHOLOGY_REFERENCE: readonly LithologyReference[] = [
  rock("granite", "Granite", "Granito", viable, "Massiveness, joints and weathering; decomposed matrix may retain corestones."),
  rock("granodiorite", "Granodiorite", "Granodiorito", viable, "Joint spacing and coherent block size."),
  rock("tonalite", "Tonalite", "Tonalito", viable, "Joint spacing and coherent block size."),
  rock("diorite", "Diorite", "Diorito", viable, "Alteration, joints and weathering.", ["quartz diorite"]),
  rock("gabbro", "Gabbro", "Gabro", viable, "Alteration and fracture density."),
  rock("norite", "Norite", "Norito", viable, "Alteration and fracture density."),
  rock("anorthosite", "Anorthosite", "Anortosito", viable, "Coherent exposed blocks."),
  rock("dolerite", "Dolerite / diabase", "Dolerito / diabásio", viable, "Jointed intrusive bodies and weathering.", ["diabase", "diabásio", "dolerito"]),
  rock("syenite", "Syenite", "Sienito", viable, "Coherence and joint spacing."),
  rock("monzonite", "Monzonite", "Monzonito", viable, "Coherence and joint spacing."),
  rock("basalt", "Basalt", "Basalto", viable, "Massive lava differs from loose volcanic debris."),
  rock("andesite", "Andesite", "Andesito", viable, "Coherence, weathering and jointing."),
  rock("dacite", "Dacite", "Dacito", viable, "Coherence, weathering and jointing."),
  rock("rhyolite", "Rhyolite", "Riolito", viable, "Flow banding and fractures."),
  rock("trachyte", "Trachyte", "Traquito", viable, "Coherent lava or intrusive exposures."),
  rock("phonolite", "Phonolite", "Fonólito", viable, "Coherent lava or intrusive exposures."),
  rock("aplite", "Aplite", "Aplito", conditional, "Body dimensions and weathering."),
  rock("pegmatite", "Pegmatite", "Pegmatito", conditional, "Body size and crystal-scale weathering."),
  rock("peridotite", "Peridotite", "Peridotito", conditional, "Alteration and fractures."),
  rock("dunite", "Dunite", "Dunito", conditional, "Alteration and fractures."),
  rock("pyroxenite", "Pyroxenite", "Piroxenito", conditional, "Alteration and fractures."),
  rock("welded_tuff", "Welded tuff / ignimbrite", "Tufo soldado / ignimbrito", conditional, "Retain explicit welding and coherence evidence.", ["welded ignimbrite", "tufo soldado", "ignimbrito soldado"]),
  rock("tuff", "Consolidated tuff", "Tufo consolidado", conditional, "Consolidation is variable; loose ash is a deposit context.", ["tufo", "tuff"]),
  rock("volcanic_breccia", "Volcanic breccia", "Brecha vulcânica", conditional, "Clast attachment and matrix coherence."),
  rock("agglomerate", "Agglomerate", "Aglomerado vulcânico", conditional, "Clast attachment and matrix coherence."),
  rock("vesicular_lava", "Vesicular / scoriaceous lava", "Lava vesicular / escoriácea", conditional, "Coherent lava differs from loose scoria.", ["vesicular lava", "scoriaceous lava", "lava vesicular", "lava escoriácea"]),
  rock("obsidian", "Obsidian / volcanic glass", "Obsidiana / vidro vulcânico", poor, "Brittle fractures and sharp surfaces; no lithological veto.", ["volcanic glass", "vidro vulcânico", "obsidiana"]),
  rock("quartzite", "Quartzite", "Quartzito", viable, "Jointing and coherent block size."),
  rock("metasandstone", "Metasandstone", "Metarenito", viable, "Bedding, cleavage and weathering."),
  rock("metagreywacke", "Metagreywacke", "Metagrauvaque", viable, "Bedding, cleavage and weathering."),
  rock("gneiss", "Gneiss", "Gnaisse", viable, "Banding and fractures."),
  rock("migmatite", "Migmatite", "Migmatito", viable, "Banding and fractures."),
  rock("amphibolite", "Amphibolite", "Anfibolito", viable, "Coherence and fractures."),
  rock("granulite", "Granulite", "Granulito", viable, "Coherence and fractures."),
  rock("eclogite", "Eclogite", "Eclogito", viable, "Coherence and fractures."),
  rock("hornfels", "Hornfels", "Corneana", viable, "Coherence and local jointing."),
  rock("schist", "Schist", "Xisto", conditional, "Massive and fissile schist require different behavior evidence."),
  rock("phyllite", "Phyllite", "Filito", conditional, "Cleavage, fissility and weathering."),
  rock("slate", "Slate", "Ardósia", conditional, "Cleavage orientation and thickness."),
  rock("marble", "Marble", "Mármore", conditional, "Coherence, surface texture and weathering."),
  rock("serpentinite", "Serpentinite", "Serpentinito", conditional, "Massive bodies differ from sheared or altered rock."),
  rock("metaconglomerate", "Metaconglomerate", "Metaconglomerado", conditional, "Matrix coherence, deformation and cleavage."),
  rock("metabreccia", "Metabreccia", "Metabrecha", conditional, "Matrix coherence, deformation and cleavage."),
  rock("sandstone", "Sandstone / gritstone", "Arenito", viable, "Cementation, porosity, weathering and moisture sensitivity; not loose sand.", ["gritstone"]),
  rock("arkose", "Arkose", "Arcose", conditional, "Cementation and feldspar weathering.", ["arenito arcósico", "arkosic sandstone"]),
  rock("greywacke", "Greywacke", "Grauvaque", viable, "Bed thickness, coherence and weathering.", ["graywacke"]),
  rock("conglomerate", "Conglomerate", "Conglomerado", conditional, "Clasts must remain attached to a coherent matrix."),
  rock("sedimentary_breccia", "Sedimentary breccia", "Brecha sedimentar", conditional, "Cementation and clast attachment."),
  rock("limestone", "Limestone", "Calcário", viable, "Bedding, coherence, porosity and weathering."),
  rock("dolostone", "Dolostone", "Dolomito", viable, "Bedding, coherence and weathering.", ["dolomite rock", "rocha dolomítica"]),
  rock("calcarenite", "Calcarenite", "Calcarenito", conditional, "Porosity and cementation."),
  rock("calcirudite", "Calcirudite", "Calcirrudito", conditional, "Porosity and cementation."),
  rock("coquina", "Coquina", "Calcário conquífero", conditional, "Shell attachment and cementation."),
  rock("travertine", "Travertine", "Travertino", conditional, "Dense bodies differ from fragile porous deposits."),
  rock("calcareous_tufa", "Calcareous tufa", "Tufo calcário", conditional, "Porosity, cementation and thickness."),
  rock("siltstone", "Siltstone", "Siltito", conditional, "Coherent beds differ from friable or thinly bedded material."),
  rock("mudstone", "Mudstone / claystone / argillite", "Argilito", conditional, "Consolidated rock differs from loose mud or clay.", ["claystone", "argillite"]),
  rock("shale", "Shale", "Folhelho", conditional, "Fissility, weathering and bed thickness."),
  rock("marl", "Marl", "Marga", poor, "Variable coherence and competent interbeds; no lithological veto."),
  rock("chalk", "Chalk", "Cré", poor, "Coherence and harder interbeds; no lithological veto."),
  rock("chert", "Chert / flint", "Sílex", conditional, "Large coherent bodies differ from small nodules.", ["flint"]),
  rock("jasper", "Jasper", "Jaspe", conditional, "Body dimensions and fracturing."),
  rock("vein_quartz", "Massive vein quartz", "Quartzo filoniano", conditional, "Body dimensions and fragmentation.", ["vein quartz"]),
  rock("silcrete", "Silcrete", "Silcrete", conditional, "Thick coherent duricrust differs from thin crust."),
  rock("ferricrete", "Ferricrete", "Ferricrete", conditional, "Thick coherent duricrust differs from thin crust."),
  rock("calcrete", "Calcrete", "Calcrete", conditional, "Thickness, cementation and coherence."),
  rock("ironstone", "Hard ironstone", "Rocha ferruginosa", conditional, "Thickness, cementation and coherence.", ["ironstone"]),
  rock("gypsum", "Gypsum", "Gesso", poor, "Often weak or soluble; no lithological veto."),
  rock("anhydrite", "Anhydrite", "Anidrite", poor, "Solubility and local condition; no lithological veto."),
  rock("rock_salt", "Rock salt", "Sal-gema", poor, "Solubility and local condition; no lithological veto.", ["halite"]),
  rock("lignite", "Lignite / coal-rich rock", "Lignito / rocha carbonosa", poor, "Preserve competent interbeds; no lithological veto.", ["lignite", "coal-rich rock", "lignito"]),
];

const normalize = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/gu, " ").trim();

/** Return all matched constituents, never just the representative map label. */
export function classifyLithologyTerms(description: string): LithologyReference[] {
  const text = ` ${normalize(description)} `;
  const matches = ROCKDEV_LITHOLOGY_REFERENCE.flatMap(item => [...item.name.split("/"), ...item.portuguese.split("/"), ...item.aliases]
    .map(normalize).filter(term => term.length >= 3).flatMap(term =>
      [...text.matchAll(new RegExp(`\\b${term}s?\\b`,"gu"))].map(match => ({item,term,start:match.index,end:match.index+match[0].length}))));
  // Specific terms (e.g. calcareous tufa, metaconglomerate) must not acquire unrelated generic constituents.
  // A separately named generic constituent elsewhere in a mixed unit remains.
  const specific = matches.filter(a => !matches.some(b => b.item.id !== a.item.id && b.term.length > a.term.length && b.start<=a.start && b.end>=a.end));
  return ROCKDEV_LITHOLOGY_REFERENCE.filter(item => specific.some(m => m.item.id === item.id));
}
