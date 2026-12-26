--------------------------- MODULE StartupOrder ---------------------------
(* standalone.py: run_server, prepare_database, _start_private_door and
   _say_when_running. Lock is acquired before this sequence. A disabled
   private door counts as configured once its environment is cleared. *)
VARIABLES done, stopped
vars == <<done, stopped>>
Init == /\ done = {"lock"} /\ stopped = FALSE
Step(task, prereq) ==
    /\ ~stopped /\ task \notin done /\ prereq \in done
    /\ done' = done \cup {task} /\ UNCHANGED stopped
Next == \/ Step("backup-check", "lock")
        \/ Step("migrate", "backup-check")
        \/ Step("services", "migrate")
        \/ Step("door", "services")
        \/ Step("http", "door")
        \/ Step("queue-index", "http")
        \/ /\ ~stopped /\ stopped' = TRUE /\ UNCHANGED done
Spec == Init /\ [][Next]_vars
Safe == /\ "http" \in done => {"lock", "backup-check", "migrate", "services", "door"} \subseteq done
        /\ "queue-index" \in done => "http" \in done
=============================================================================
