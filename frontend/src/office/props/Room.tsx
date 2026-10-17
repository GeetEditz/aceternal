import { DOOR, ROOM } from "../layout";
import { officeMaterials } from "../materials";
import { Block } from "./Block";

const T = 0.16; // wall thickness

/** Floor slab and the two back walls of the Open Studio, cut away like a model. */
export function Room() {
  const m = officeMaterials();
  const hw = ROOM.width / 2;
  const hd = ROOM.depth / 2;
  const h = ROOM.wallHeight;
  // Left wall is split around the entrance.
  const doorZ = DOOR.inside[1];
  const doorHalf = 0.8;
  const leftA = doorZ - doorHalf - -hd; // from back corner to door
  const leftB = hd - (doorZ + doorHalf); // from door to front edge

  return (
    <group>
      <Block size={[ROOM.width, 0.12, ROOM.depth]} position={[0, -0.06, 0]} material={m.floor} edges />
      <Block size={[ROOM.width, h, T]} position={[0, h / 2, -hd + T / 2]} material={m.wall} edges />
      <Block size={[T, h, leftA]} position={[-hw + T / 2, h / 2, -hd + leftA / 2]} material={m.wall} edges />
      <Block size={[T, h, leftB]} position={[-hw + T / 2, h / 2, hd - leftB / 2]} material={m.wall} edges />
      {/* lintel over the door */}
      <Block size={[T, 0.5, doorHalf * 2]} position={[-hw + T / 2, h - 0.25, doorZ]} material={m.wall} edges />
    </group>
  );
}

/** A hairline ring on the floor marking the stand-up circle. */
export function StandupCircle({ radius }: { radius: number }) {
  const m = officeMaterials();
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]} material={m.detail}>
      <ringGeometry args={[radius - 0.03, radius, 64]} />
    </mesh>
  );
}
