// Registered test notifications only. No sign-in, test customer or public checkout.
export const testWorker = "trackvocal-pancake-t69-7b4de2fe";
export const isolatedOrigin = "https://" + testWorker + ".wxic2758.workers.dev";
export const maxWindow = 30 * 60_000;

export async function project(label, ...parts) {
  const encoded = new TextEncoder().encode(JSON.stringify([testWorker, "test", label, ...parts]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoded));
  return Array.from(digest, n=>n.toString(16).padStart(2,"0")).join("");
}

// Only non-reversible digests are available to the dedicated receiver.
// The local operator derives the same scoped order/product keys.
export async function isolatedBindings({store,merchant}) {
  return {
    TV_TEST_STORE_HASH:await project("store",store),
    TV_TEST_SCOPE_HASH:await project("scope",merchant,store),
  };
}
export async function isolatedProduct(store, product) {
  return project("product",store,product);
}
export const testScope = bindings => "trackvocal/test/"+bindings.TV_TEST_SCOPE_HASH;
