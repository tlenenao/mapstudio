#!/bin/sh
# Restores a file written by backup.sh:
#   sh deploy/restore.sh check <file>            in a database of its own, removed at the end. The service goes on.
#   sh deploy/restore.sh replace <file> [--yes]  in place of the present data, which it erases.
# Either way the file is first restored whole next to the present data: a bad one is refused before anything stops.
set -eu

fail() { echo "restore: $*" >&2; exit 1; }
compose() { docker compose --file "$(dirname "$0")/compose.yaml" "$@"; }
sql() { # <database>, the commands on the standard input
  compose exec -T database psql --username mapstudio --dbname "$1" --no-psqlrc --quiet --tuples-only --no-align \
    --field-separator ' ' --set ON_ERROR_STOP=1
}
counts() { # <database>: one line for each table
  sql "$1" <<'SQL'
select format('select %L, count(*) from %I', tablename, tablename) from pg_tables
where schemaname = 'public' order by tablename \gexec
SQL
}

action=${1:-}
file=${2:-}
case "$action $# ${3:-}" in
  'check 2 ' | 'replace 2 ' | 'replace 3 --yes') ;;
  *) fail 'usage: restore.sh check <file> | restore.sh replace <file> [--yes]' ;;
esac
[ -f "$file" ] && [ -r "$file" ] || fail "cannot read $file"
gzip -t <"$file" || fail 'this file is truncated, altered, or was not written by backup.sh. Nothing was changed'

# PostgreSQL stops when its disk is full, and the service with it. 1 GB more, for its log.
needed=$(($(gzip -dc <"$file" | wc -c) / 1024 + 1048576))
free=$(compose exec -T database df -Pk /var/lib/postgresql </dev/null | awk 'NR == 2 { print $4 }')
[ "$needed" -lt "$free" ] || fail "needs $needed KB on the disk of the database, which has $free. Nothing was changed"

created=
halted=
cleanup() {
  status=$?
  trap '' HUP INT TERM
  if [ -n "$created" ]; then echo 'drop database if exists mapstudio_check;' | sql postgres || status=1; fi
  if [ -n "$halted" ]; then compose start server || status=1; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

echo 'create database mapstudio_check template template0;' | sql postgres ||
  fail 'no mapstudio_check database: another restore is running, or one was cut. See deploy/README.md'
created=yes
gzip -dc <"$file" | compose exec -T database pg_restore --username mapstudio --dbname mapstudio_check \
  --single-transaction --exit-on-error || fail 'PostgreSQL refuses this file. Nothing was changed'
restored=$(counts mapstudio_check)
echo "$restored" | grep -q '^definitions ' || fail 'this is no backup of MapStudio. Nothing was changed'
printf 'The file holds, in rows for each table:\n%s\n' "$restored"
[ "$action" = replace ] || exit 0

present=$(counts mapstudio) || present='(cannot be read)'
printf '\nThis will erase the database mapstudio, which now holds:\n%s\n' "$present"
former=$(echo "select 'and the database mapstudio_replaced, left by a former restore' from pg_database
  where datname = 'mapstudio_replaced';" | sql postgres)
[ -z "$former" ] || echo "$former"
if [ $# -eq 2 ]; then
  printf 'Type the name of the database, mapstudio, to erase it: '
  read -r answer || answer=
  [ "$answer" = mapstudio ] || fail 'not confirmed. Nothing was changed'
fi

running=$(compose ps --quiet server)
halted=$running
compose stop server
sql postgres <<'SQL' || fail 'the databases cannot be swapped: is one still in use? The present data is unchanged'
drop database if exists mapstudio_replaced;
begin;
alter database mapstudio rename to mapstudio_replaced;
alter database mapstudio_check rename to mapstudio;
commit;
SQL
created=
halted=
if [ -n "$running" ]; then
  compose start server
  tries=60
  until state=$(compose exec -T server node -e "fetch('http://127.0.0.1:21000/health', { signal: AbortSignal.timeout(5000) })
    .then(async (r) => { console.log(await r.text()); process.exit(r.ok ? 0 : 1); })
    .catch(() => process.exit(1))" </dev/null 2>/dev/null); do
    tries=$((tries - 1))
    case "$tries $state" in
      '0 '*'"database":"ok"'*'"render":"down"'*)
        fail 'the file is restored and the service reads it, but the renderer is down: start it, or read its log.' \
          'The former data is still in the database mapstudio_replaced' ;;
    esac
    [ "$tries" -gt 0 ] || fail 'the file is restored, but the service is not healthy: read its log. An image older' \
      'than the backup refuses to start. The former data is still in the database mapstudio_replaced'
    sleep 1
  done
else
  echo 'The service was stopped, and is left so.'
fi
echo 'drop database mapstudio_replaced;' | sql postgres
echo 'restore: done'
