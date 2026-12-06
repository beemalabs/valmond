import starterLooks from "../catalog.mjs";

const apparelSizes = ["XS", "S", "M", "L", "XL", "XXL"];
const footwearSizes = Array.from({ length: 11 }, (_, index) => `EU ${index + 36}`);

export const starter = {
  brand: "VALMOND",
  season: "Autumn / Winter 26",
  collectionTitle: "Nine worlds, one walk.",
  collectionDescription: "Wool, silk and raw denim meet changing light, from graphite concrete to pale lilac plaster.",
  houseQuote: "“Clothes should arrive the way light does — quietly, and all at once.”",
  houseDescription: "VALMOND works from cloth outward. We start with the weight of a coat, the fall of a pleat and the line a sleeve leaves against the light.",
  houseClosing: "A charcoal bomber starts the walk. Silk and raw denim follow, then black satin and a slate knit shaped at the shoulder.",
  contactEmail: "clientcare@valmond.example",
  looks: starterLooks.map((look, index) => {
    const art = index + 1;
    return {
      ...look,
      id: `look-${art}`,
      art,
      modelImage: null,
      worldImage: null,
      pieces: look.pieces.map((piece) => ({
        ...piece,
        sizes: [...(piece.position === "feet" ? footwearSizes : apparelSizes)],
      })),
    };
  }),
};

export const publicPath = (slug) => slug === "valmond" ? "/" : `/s/${slug}`;

export function modelSource(look, format = "webp", sceneIndex = 0) {
  const scene = Array.isArray(look.scenes) && look.scenes.length
    ? look.scenes[sceneIndex]
    : look;
  return scene?.modelImage ? `/media/${scene.modelImage}` : `/assets/looks/look${look.art}.${format}`;
}

export function worldSource(look, small = false, format = "webp", sceneIndex = 0) {
  const scene = Array.isArray(look.scenes) && look.scenes.length
    ? look.scenes[sceneIndex]
    : look;
  return scene?.worldImage
    ? `/media/${scene.worldImage}`
    : `/assets/worlds/world${look.art}${small ? "-sm" : ""}.${format}`;
}
