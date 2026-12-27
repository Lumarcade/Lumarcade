------------------- MODULE RecoverySwitch -------------------
EXTENDS Naturals
VARIABLES phase, replaced
vars == <<phase, replaced>>
Init == phase = "live" /\ replaced = 0
Verify == phase = "live" /\ phase' = "offline" /\ UNCHANGED replaced
Rescue == phase = "offline" /\ phase' = "journal" /\ UNCHANGED replaced
Swap == phase = "journal" /\ replaced < 2 /\ replaced' = replaced + 1 /\ UNCHANGED phase
Commit == phase = "journal" /\ replaced = 2 /\ phase' = "live" /\ UNCHANGED replaced
Crash == phase \in {"offline","journal","rollback"} /\ phase' = "rollback" /\ UNCHANGED replaced
Undo == phase = "rollback" /\ IF replaced > 0
        THEN replaced' = replaced - 1 /\ UNCHANGED phase
        ELSE phase' = "live" /\ UNCHANGED replaced
Next == Verify \/ Rescue \/ Swap \/ Commit \/ Crash \/ Undo
Spec == Init /\ [][Next]_vars
Safe == phase = "live" => replaced \in {0,2}
======================================================
