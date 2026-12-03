// Public interface of the gallery module. Everything else in
// modules/gallery/ is private implementation — same convention as
// modules/library/index.ts.

export { galleryPlugin as registerGalleryModule, deleteGalleryUserData, galleryImageUrl, galleryImageOwner, existingGalleryImageIds, adminDeleteGalleryImage } from "./plugin.js";
