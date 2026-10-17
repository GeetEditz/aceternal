import { useMemo } from "react";
import type { AgentStatus } from "@/types/events";
import { Character } from "./characters/Character";
import { PROPS, ringRadius, seat, slotCount } from "./layout";
import { useOffice } from "./officeStore";
import { Desk } from "./props/Desk";
import { FilingCabinet, ManagerOffice, QualityScanner, TaskBoard, TestRunner } from "./props/Equipment";
import { Room, StandupCircle } from "./props/Room";

/**
 * The Open Studio (Agile and Build Mode default): one open room, desks in a
 * ring around the stand-up circle, task board wall, shared equipment and the
 * Manager's glass office. Desks appear for however many agents the team has.
 */
export function StudioScene({ selectedId, onSelect }: { selectedId: string | null; onSelect: (id: string) => void }) {
  const agents = useOffice((s) => s.office.agents);
  const list = useMemo(() => Object.values(agents), [agents]);
  const slots = slotCount(list.length);

  // A desk per slot; its lamp shows the status of whoever sits there.
  const statusBySeat = useMemo(() => {
    const map = new Map<number, AgentStatus>();
    for (const a of list) if (a.presence !== "leaving") map.set(a.seat, a.status);
    return map;
  }, [list]);

  const busyAt = (prop: "test_runner" | "scanner"): AgentStatus | null =>
    list.some((a) => a.spot.kind === "prop" && a.spot.prop === prop) ? "tool" : null;

  return (
    <group>
      <Room />
      <StandupCircle radius={Math.min(1.8, ringRadius(slots) - 1.3)} />
      {Array.from({ length: slots }, (_, i) => {
        const s = seat(i, slots);
        return (
          <Desk key={`${slots}-${i}`} position={[s.desk[0], 0, s.desk[1]]} rotation={s.facing} status={statusBySeat.get(i) ?? null} />
        );
      })}
      <TaskBoard spot={PROPS.board} />
      <FilingCabinet spot={PROPS.cabinet} />
      <TestRunner spot={PROPS.test_runner} active={busyAt("test_runner")} />
      <QualityScanner spot={PROPS.scanner} active={busyAt("scanner")} />
      <ManagerOffice spot={PROPS.manager} />
      {list.map((a) => (
        <Character key={a.ref.id} agent={a} slots={slots} selected={a.ref.id === selectedId} onSelect={onSelect} />
      ))}
    </group>
  );
}
