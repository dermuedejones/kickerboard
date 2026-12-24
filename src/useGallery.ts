import { useLiveJson } from './useLiveJson'
import type { GalleryItem } from './gallery'

type Album = {photos:GalleryItem[],entries:GalleryItem[]}

// The gallery has its own revision, independent of tournament and score updates.
// Unchanged albums return just a 304. Photos are loaded separately on demand.
export function useGallery(path:string|null) {
  const {data:album,offline,refresh} = useLiveJson<Album>(path)
  return {album,offline,refresh}
}
