import { flattenToAppURL, toPublicURL } from '@plone/volto/helpers/Url/Url';

/**
 * Builds the enclosure of a feed item from the image in its catalog metadata.
 *
 * - The image of a relation (`preview_image_link`) lives in another content
 *   object: its `base_path` is the path to use, as Volto's `Image` does.
 * - Plone does not create scales that are larger than the original, so a small
 *   image has no `preview` scale. The original is used instead.
 *
 * @function getItemImage
 * @param {Object} item - A catalog item as returned by `@querystring-search`.
 * @return {Object|undefined} `url`, `type` and `size`, or undefined if the item
 * has no usable image.
 */
export function getItemImage(item) {
  const image = item.image_scales?.[item.image_field]?.[0];
  if (!image) return undefined;

  const preview = image.scales?.preview?.download;
  const download = preview || image.download;
  if (!download) return undefined;

  const basePath = flattenToAppURL(
    image.base_path || item['@id'] || item.getURL || '',
  ).replace(/\/+$/, '');

  return {
    url: `${toPublicURL(basePath)}/${download}`,
    // A scale can have another format than the original. Without a type, the
    // `rss` package takes it from the file extension.
    type: preview ? undefined : image['content-type'],
    size: image.size,
  };
}
