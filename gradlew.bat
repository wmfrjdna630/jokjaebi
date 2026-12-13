@echo off
setlocal
set "GRADLE_WRAPPER_DIR=%~dp0"
set "GRADLE_WRAPPER_JAVA=java.exe"
if defined JAVA_HOME set "GRADLE_WRAPPER_JAVA=%JAVA_HOME%\bin\java.exe"
"%GRADLE_WRAPPER_JAVA%" "-Dorg.gradle.appname=gradlew" -jar "%GRADLE_WRAPPER_DIR%gradle\wrapper\gradle-wrapper.jar" %*
exit /b %ERRORLEVEL%
