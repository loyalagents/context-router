#!/usr/bin/env bash
# Sourced only by the packaging step. Never move the runner's TMPDIR, runtime
# state, diagnostics or the PostgreSQL service onto the disposable mount.
packaging_has_room() {
  local available id controllers group unified='' memory='' root directory limit usage
  local limit_file=memory.max usage_file=memory.current
  # Reserve at least 6 GiB for compiler processes, Chromium and the OS in
  # addition to the 6 GiB hard limit for source, stage and deploy outputs.
  available=$(awk '/^MemAvailable:/ {print $2}' "$1") || return 1
  [[ $available =~ ^[0-9]+$ ]] && (( available >= 12 * 1024 * 1024 )) || return 1

  # A job may inherit a tighter limit from a parent systemd slice. Check
  # each visible limit against usage at that same level, up to the mount.
  while IFS=: read -r id controllers group; do
    if [[ ,$controllers, == *,memory,* ]]; then memory=$group; fi
    if [[ $id == 0 && -z $controllers ]]; then unified=$group; fi
  done < "$3" || return 1
  if [[ -n $memory ]]; then
    root=$2/memory
    group=$memory
    limit_file=memory.limit_in_bytes
    usage_file=memory.usage_in_bytes
  else
    root=$2
    group=$unified
  fi
  [[ $group == /* && /$group/ != */../* ]] || return 1
  directory="$root${group%/}"
  while [[ -d $directory ]]; do
    if [[ -e $directory/$limit_file ]]; then
      read -r limit < "$directory/$limit_file" || return 1
      if [[ $limit != max ]]; then
        read -r usage < "$directory/$usage_file" || return 1
        [[ $limit =~ ^[0-9]+$ && $usage =~ ^[0-9]+$ ]] || return 1
        (( limit - usage >= 12 * 1024 * 1024 * 1024 )) || return 1
      fi
    fi
    [[ $directory != "$root" ]] || return 0
    directory=${directory%/*}
  done
  return 1
}

finish_packaging_mount() {
  local status=$? directory=$CI_PACKAGING_SCRATCH entry
  # The smoke owns removal. Never hide a retained journal recovery path,
  # follow a replacement directory or try a lazy/forced unmount.
  if [[ -L $directory || $(stat -c '%d:%i' "$directory") != "$packaging_mount_id" ]] ||
      ! mountpoint -q "$directory" ||
      ! entry=$(find "$directory" -mindepth 1 -maxdepth 1 -print -quit) || [[ -n $entry ]]; then
    echo 'Packaging scratch cleanup could not be confirmed' >&2
    exit 1
  fi
  sudo -n umount -- "$directory" || exit 1
  rmdir -- "$directory" || exit 1
  exit "$status"
}

prepare_packaging_mount() {
  unset CI_PACKAGING_SCRATCH
  local directory
  if [[ ${GITHUB_ACTIONS:-} == true && ${PACKAGING_RUNNER:-} == github-hosted && ${RUNNER_OS:-} == Linux ]] &&
      packaging_has_room /proc/meminfo /sys/fs/cgroup /proc/self/cgroup &&
      directory=$(mktemp -d /tmp/cr-pkg.XXXXXXXX); then
    if sudo -n mount -t tmpfs -o "size=6G,nr_inodes=600000,mode=0700,uid=$UID,nodev,nosuid,exec" tmpfs "$directory"; then
      packaging_mount_id=$(stat -c '%d:%i' "$directory")
      export CI_PACKAGING_SCRATCH="$directory"
      trap finish_packaging_mount EXIT
      echo 'packaging-storage: tmpfs=1 limitMiB=6144'
      return 0
    fi
    rmdir -- "$directory" || return 1
  fi
  echo 'packaging-storage: tmpfs=0 limitMiB=0'
}
