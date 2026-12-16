import { notFound } from "next/navigation";

import { requireClientPage } from "@/lib/clientAuth";
import { assignedWorkoutProgramDetail, getClientProgramStart } from "@/lib/clientApp";
import { listExercises } from "@/lib/exerciseLibrary";
import { buildExerciseMediaMap, buildExerciseVideoMap } from "@/lib/workoutPreviewMedia";
import { WorkoutProgramDetail } from "@/components/clientapp/WorkoutProgramDetail";
import { listSessions, openSession } from "@/lib/workoutLog";
import { nextDayAfter } from "@/lib/trainingProgress";

export const dynamic = "force-dynamic";

export default async function ClientWorkoutProgramPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ day?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { clientId } = requireClientPage();
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) notFound();

  // assignedWorkoutProgramDetail IS the ownership check (an inner join
  // against this client's own client_workout_programs rows) — null means
  // "not assigned to this client" just as much as "no such program", and
  // both render the same not-found. A client can never open another
  // client's program, or an unassigned one, by guessing an id.
  const program = assignedWorkoutProgramDetail(clientId, id);
  if (!program) notFound();

  // Exercise thumbnails, same lookup the admin preview uses — only needed
  // for "detailed" programs (the only type with exercise rows to enrich).
  const libraryRows = program.type === "detailed" ? listExercises() : [];
  const media = buildExerciseMediaMap(libraryRows);
  const videos = buildExerciseVideoMap(libraryRows);

  const open = openSession(clientId);
  const day = Number(searchParams.day);
  // Default to explicit ?day=, else open session, else client's next/starting day.
  let fallbackDay = 0;
  if (program.days.length > 0) {
    const start = getClientProgramStart(clientId, id);
    const last = listSessions(clientId, 200).find(
      (s) => s.programId === id && (s.finishedAt ?? 0) >= (start?.startUpdatedAt ?? 0),
    );
    const clampedStart = Math.min(Math.max(0, start?.startDayPosition ?? 0), program.days.length - 1);
    fallbackDay = last ? nextDayAfter(last.dayPosition, program.days.length) : clampedStart;
  }
  const initialDay =
    Number.isInteger(day) && day >= 0
      ? day
      : open?.programId === id && open.dayPosition >= 0
        ? open.dayPosition
        : fallbackDay;

  return (
    <WorkoutProgramDetail
      program={program}
      media={media}
      videos={videos}
      open={open ? { id: open.id, programId: open.programId, dayPosition: open.dayPosition, dayName: open.dayName } : null}
      initialDay={initialDay}
    />
  );
}
