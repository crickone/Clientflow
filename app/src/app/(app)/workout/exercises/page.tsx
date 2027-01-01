import { PageHeader } from "@/components/layout/PageHeader";
import { requireUser } from "@/lib/auth";
import { listExercises } from "@/lib/exerciseLibrary";
import { listProgramTargets, listWorkoutTargets } from "@/lib/exercisePlaylist";
import { ExerciseLibraryView } from "@/components/workout/ExerciseLibraryView";

export const dynamic = "force-dynamic";

export default async function ExerciseLibraryPage() {
  await requireUser();
  const exercises = listExercises();
  const workouts = listWorkoutTargets();
  const programs = listProgramTargets();
  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Workout"
        title="Exercise Library"
        subtitle="Browse exercises, quick-create a workout, or tap + beside any exercise to add it to a workout or program."
      />
      <ExerciseLibraryView
        exercises={exercises}
        initialWorkouts={workouts}
        initialPrograms={programs}
      />
    </div>
  );
}
