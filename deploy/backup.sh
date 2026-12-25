#!/bin/sh
# Saves the whole database, images included: sh deploy/backup.sh <folder>
# A file under its final name is whole: written under another one, read again to its end, then renamed.
# gzip around the dump, not inside: its checksum then covers every byte.
set -eu
umask 077

fail() { echo "backup: $*" >&2; exit 1; }
compose() { docker compose --file "$(dirname "$0")/compose.yaml" "$@"; }

[ $# -eq 1 ] || fail 'usage: backup.sh <folder>'
# Not created: it may be a disk that is not mounted.
[ -d "$1" ] || fail "no such folder: $1"
folder=$(cd "$1" && pwd)
day=$(date +%Y-%m-%d)
month=${day%-*}
lock=$folder/.lock
mkdir "$lock" || fail "another backup is running. If none is, one was cut: remove $lock"
trap 'rm -rf "$lock" "$folder/daily/.new" "$folder/monthly/.new"' EXIT
trap 'exit 1' HUP INT TERM
mkdir -p "$folder/daily" "$folder/monthly"

new=$folder/daily/.new
# The delegated tokens stay out. No password: PostgreSQL trusts its own container.
{
  compose exec -T database pg_dump --username mapstudio --format custom --compress none \
    --exclude-table-data job_grants mapstudio </dev/null && : >"$lock/dumped"
} | gzip >"$new"
[ -e "$lock/dumped" ] || fail 'pg_dump failed. Nothing was saved nor removed'
{ gzip -t <"$new" && gzip -dc <"$new" | compose exec -T database pg_restore --file /dev/null; } ||
  fail 'the file cannot be read again. Nothing was saved nor removed'
sync "$new"
mv -f "$new" "$folder/daily/$day.dump.gz"
if [ ! -e "$folder/monthly/$month.dump.gz" ]; then
  cp "$folder/daily/$day.dump.gz" "$folder/monthly/.new"
  sync "$folder/monthly/.new"
  mv "$folder/monthly/.new" "$folder/monthly/$month.dump.gz"
fi

# By number, never by age: backups that stopped working months ago remove nothing.
# The file of now is left out of the list: it stays even when the clock went back.
purge() { # <folder> <pattern> <file of now> <how many others stay>
  ls "$1" | grep -Ex "$2\.dump\.gz" | grep -vxF "$3.dump.gz" | sort -r | tail -n "+$(($4 + 1))" |
    while read -r old; do rm -f "$1/$old"; done
}
purge "$folder/daily" '[0-9]{4}-[0-9]{2}-[0-9]{2}' "$day" 29
purge "$folder/monthly" '[0-9]{4}-[0-9]{2}' "$month" 11
echo "backup: $folder/daily/$day.dump.gz, $(wc -c <"$folder/daily/$day.dump.gz") bytes"
