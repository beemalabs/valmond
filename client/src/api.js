export async function api(path, options = {}) {
  const response = await fetch(path, { credentials: "same-origin", ...options });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response. Try again.");
  }
  if (!response.ok) {
    const error = new Error(payload.error?.message ?? "The request could not be completed.");
    error.status = response.status;
    error.field = payload.error?.field;
    throw error;
  }
  return payload;
}

export function storefrontSlug(pathname) {
  return /^\/s\/([a-z0-9-]+)\/?$/.exec(pathname)?.[1] ?? "valmond";
}

export function lookScenes(look) {
  return Array.isArray(look.scenes) && look.scenes.length
    ? look.scenes
    : [{ modelImage: look.modelImage ?? null, worldImage: look.worldImage ?? null }];
}

export function modelSource(look, format = "webp", sceneIndex = 0) {
  const scene = lookScenes(look)[sceneIndex];
  return scene?.modelImage
    ? `/media/${scene.modelImage}`
    : `/assets/looks/look${look.art}.${format}`;
}

export function worldSource(look, small = false, format = "webp", sceneIndex = 0) {
  const scene = lookScenes(look)[sceneIndex];
  if (scene?.worldImage) return `/media/${scene.worldImage}`;
  return `/assets/worlds/world${look.art}${small ? "-sm" : ""}.${format}`;
}
