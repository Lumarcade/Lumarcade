------------------- MODULE ServiceStop -------------------
VARIABLES host, worker, lock
vars == <<host,worker,lock>>
Init == host = "running" /\ worker = "active" /\ lock
Signal == host = "running" /\ host' = "stopping" /\ UNCHANGED <<worker, lock>>
Drain == host = "stopping" /\ worker = "active" /\ worker' = "drained" /\ UNCHANGED <<host,lock>>
Flush == worker = "drained" /\ worker' = "exited" /\ lock' = FALSE /\ UNCHANGED host
Done == worker = "exited" /\ host' = "stopped" /\ UNCHANGED <<worker, lock>>
Crash == worker = "active" /\ worker' = "exited" /\ host' = "failed" /\ lock' = FALSE
Spec == Init /\ [][Signal \/ Drain \/ Flush \/ Done \/ Crash]_vars
Safe == (host = "stopped" => ~lock) /\ (worker = "active" => lock)
======================================================
