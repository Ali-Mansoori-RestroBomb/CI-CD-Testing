import PinnedScene from "@/components/scrollytelling/PinnedScene";
import { SCENES } from "./scene-config";

export default function Scene01Door() {
  // First scene: initialVisible so the hero text is the LCP element on first paint,
  // not gated behind scroll-driven opacity.
  return <PinnedScene scene={SCENES[0]} initialVisible />;
}
