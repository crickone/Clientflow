import { notFound } from "next/navigation";

import { requireClientPage } from "@/lib/clientAuth";
import { exerciseHistory, getSession } from "@/lib/workoutLog";
import { listExercises } from "@/lib/exerciseLibrary";
import { buildExerciseVideoMap } from "@/lib/workoutPreviewMedia";
import { WorkoutLogger } from "@/components/clientapp/WorkoutLogger";

export const dynamic = "force-dynamic";

export default async function WorkoutLogPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { clientId, client } = requireClientPage();
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  // getSession is the ownership check: another member's session id is null.
  const session = getSession(clientId, id);
  if (!session) notFound();
  const { previous, previousAt } = exerciseHistory(clientId, session.exercises.map((e) => e.exerciseKey), session.id, session.startedAt);
  const videos = buildExerciseVideoMap(listExercises());
  return (
    <WorkoutLogger
      session={session}
      previous={previous}
      previousAt={previousAt}
      unit={client.weightUnit === "lb" ? "lb" : "kg"}
      videos={videos}
    />
  );
}
