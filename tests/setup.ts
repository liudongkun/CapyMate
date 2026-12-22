// Unit/API fixtures must never emit external SDK telemetry.
process.env.DO_NOT_TRACK = "1";
