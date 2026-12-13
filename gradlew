#!/bin/sh
set -eu

wrapper_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
java_command=java
if [ -n "${JAVA_HOME:-}" ]; then
    java_command="$JAVA_HOME/bin/java"
fi
exec "$java_command" -Dorg.gradle.appname=gradlew -jar "$wrapper_dir/gradle/wrapper/gradle-wrapper.jar" "$@"
