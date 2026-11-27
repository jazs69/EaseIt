import { FolioSkeleton } from '@/components/common/skeletons';

/** Shown at once on navigation; the page streams in when its data arrives. */
export default function Loading() {
  return <FolioSkeleton />;
}
