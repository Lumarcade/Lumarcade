------------------- MODULE WatchHeartbeat -------------------
VARIABLES worker, report, closed
vars == <<worker,report,closed>>
Init == worker = "off" /\ report = "pending" /\ ~closed
Start == worker = "off" /\ worker' = "live" /\ report' = "live" /\ ~closed'
Fail == worker = "live" /\ worker' = "retry" /\ report' = "error" /\ UNCHANGED closed
Retry == worker = "retry" /\ worker' = "live" /\ report' = "live" /\ UNCHANGED closed
Expire == report = "live" /\ report' = "pending" /\ UNCHANGED <<worker,closed>>
Stop == ~closed /\ closed' /\ worker' = "off" /\ report' = "pending"
Repeat == closed /\ UNCHANGED vars
Spec == Init /\ [][Start \/ Fail \/ Retry \/ Expire \/ Stop \/ Repeat]_vars
Safe == (report = "live" => worker = "live") /\ (closed => worker = "off")
======================================================
