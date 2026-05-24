import PinnedScene from "@/components/scrollytelling/PinnedScene";
import { SCENES } from "./scene-config";

export default function Scene02WrongOrder() {
  return <PinnedScene scene={SCENES[1]} />;
}
