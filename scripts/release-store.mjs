// Core checks out the entire manifest commit to import a skill. Keep long registry
// receipt paths out of that checkout, even for releases made after the first one.
const releases = "apps/haas.mockups/releases/";
// Leave space for a 119-character child Core checkout root and a terminator.
const maxPathLength = 140;

export function createReleaseStore(MetadataStore, root, metadataBranch) {
  const packages = new MetadataStore(root, "app-packages");

  class ReleaseStore extends MetadataStore {
    async update(message, changesForHead, options) {
      let files;
      const commit = await super.update(message, async (head) => {
        const changes = await changesForHead(head);
        // MetadataStore can retry against a newer head. Only mirror the final write.
        files = Object.entries(changes ?? {}).filter(([path]) => path.startsWith(releases));
        if (files.length) {
          for (const [path, file] of files) {
            if (!file.immutable || path.length > maxPathLength) {
              throw new Error(`Invalid or oversized install path: ${path}`);
            }
          }
          const firstPath = files[0][0];
          const prefix = firstPath.slice(0, firstPath.indexOf("/", releases.length) + 1);
          if (!changes[prefix + "manifest.json"] || !changes[prefix + "release.json"] ||
              !changes[prefix + "skills/mockups/SKILL.md"]) {
            throw new Error("Incomplete Mockups install package.");
          }
        }
        return changes;
      }, options);
      if (!files.length) return commit;

      // The publisher verifies the returned commit and pins that exact SHA before
      // advancing stable. A failed mirror leaves the feed on its previous release.
      return packages.update(message, () => Object.fromEntries(files), options);
    }
  }

  return new ReleaseStore(root, metadataBranch);
}
