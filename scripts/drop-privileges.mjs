// The entrypoint prepares the mounted data directory, then Node drops privileges
// before importing the HTTP server or opening any sockets.
if (process.getuid() === 0) {
  process.initgroups("node", "node");
  process.setgid("node");
  process.setuid("node");
}
