@echo off
setlocal EnableExtensions

if exist "%USERPROFILE%\.cargo\bin" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

where git >nul 2>&1
if errorlevel 1 (
    echo Git is not installed or is not available in PATH.
    exit /b 1
)
where powershell.exe >nul 2>&1
if errorlevel 1 (
    echo Windows PowerShell is not available.
    exit /b 1
)
where cargo >nul 2>&1
if errorlevel 1 (
    echo Rust and Cargo are required. Install Rust with the MSVC toolchain first.
    exit /b 1
)
where node >nul 2>&1
if errorlevel 1 (
    echo Node.js is required. Install Node.js and make sure node is available in PATH.
    exit /b 1
)

set "MOVIEX_TAG=%~1"
if not defined MOVIEX_TAG set /p "MOVIEX_TAG=Release tag (for example v1.2.3): "

powershell.exe -NoProfile -Command "if ($env:MOVIEX_TAG -notmatch '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$') { exit 1 }"
if errorlevel 1 (
    echo Invalid version. Use vMAJOR.MINOR.PATCH, optionally with a prerelease suffix.
    exit /b 1
)

pushd "%~dp0.." >nul 2>&1
if errorlevel 1 (
    echo Could not open the repository folder containing APP.
    exit /b 1
)
git rev-parse --show-toplevel >nul 2>&1
if errorlevel 1 (
    popd
    echo This folder is not inside a Git repository. Clone or initialize the repository first.
    exit /b 1
)

set "BRANCH="
for /f "delims=" %%B in ('git branch --show-current 2^>nul') do set "BRANCH=%%B"
if not defined BRANCH (
    popd
    echo Releases must start from a named Git branch, not a detached HEAD.
    exit /b 1
)

git remote get-url origin >nul 2>&1
if errorlevel 1 (
    popd
    echo No Git remote named origin is configured.
    exit /b 1
)

git ls-files --error-unmatch ^
    .github/workflows/release.yml ^
    APP/release.bat ^
    APP/scripts/set-version.ps1 ^
    APP/ui/launch.js ^
    APP/scripts/configure-android-signing.ps1 ^
    APP/scripts/enable-android-tv.ps1 >nul 2>&1
if errorlevel 1 (
    popd
    echo Commit the release workflow and scripts to the repository before creating a release.
    exit /b 1
)

set "DIRTY_WORKTREE="
git status --porcelain --untracked-files=all | findstr /r /c:"." >nul
if not errorlevel 1 set "DIRTY_WORKTREE=1"

set "LOCAL_TAG_EXISTS="
git show-ref --verify --quiet "refs/tags/%MOVIEX_TAG%"
if not errorlevel 1 set "LOCAL_TAG_EXISTS=1"

set "REMOTE_TAG_EXISTS="
set "REMOTE_TAG="
for /f "delims=" %%T in ('git ls-remote --tags origin "refs/tags/%MOVIEX_TAG%"') do set "REMOTE_TAG=1"
if defined REMOTE_TAG set "REMOTE_TAG_EXISTS=1"

echo.
echo This will update the app version, run tests, build Windows installers,
if defined DIRTY_WORKTREE echo commit all existing working-tree changes,
if defined LOCAL_TAG_EXISTS echo replace the existing local tag %MOVIEX_TAG%,
if defined REMOTE_TAG_EXISTS echo replace the existing remote tag %MOVIEX_TAG%,
echo create tag %MOVIEX_TAG%, and push the branch and tag.
choice /c YN /n /m "Continue? [Y/N] "
if errorlevel 2 (
    popd
    echo Release cancelled.
    exit /b 1
)

cargo tauri --version >nul 2>&1
if errorlevel 1 (
    echo Installing the Tauri v2 CLI...
    cargo install tauri-cli --version "^2" --locked
    if errorlevel 1 goto :failed
    if exist "%USERPROFILE%\.cargo\bin" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "APP\scripts\set-version.ps1" -Version "%MOVIEX_TAG%" -AppDirectory "APP"
if errorlevel 1 goto :failed

pushd APP
if errorlevel 1 goto :failed
cargo fmt --manifest-path Cargo.toml -- --check
if errorlevel 1 goto :build_failed
cargo test --manifest-path Cargo.toml
if errorlevel 1 goto :build_failed
call npm --prefix .. ci
if errorlevel 1 goto :build_failed
call npm --prefix .. run build
if errorlevel 1 goto :build_failed
call npm --prefix .. test
if errorlevel 1 goto :build_failed
cargo tauri build --ci --bundles nsis,msi
if errorlevel 1 goto :build_failed
popd

git diff --check
if errorlevel 1 goto :failed
git add --all
if errorlevel 1 goto :failed
git diff --cached --quiet
if errorlevel 2 goto :failed
if errorlevel 1 (
    git commit -m "Release MovieX Connect %MOVIEX_TAG%"
    if errorlevel 1 goto :failed
) else (
    echo Version files already match %MOVIEX_TAG%; no release commit is needed.
)
if defined LOCAL_TAG_EXISTS git tag -d "%MOVIEX_TAG%"
if errorlevel 1 goto :failed
git tag -a "%MOVIEX_TAG%" -m "MovieX Connect %MOVIEX_TAG%"
if errorlevel 1 goto :failed
if defined REMOTE_TAG_EXISTS (
    git push --force origin ":refs/tags/%MOVIEX_TAG%"
    if errorlevel 1 goto :failed
)
git push --atomic origin "HEAD:refs/heads/%BRANCH%" "refs/tags/%MOVIEX_TAG%"
if errorlevel 1 (
    echo Push failed. The local commit and tag were kept; inspect Git status before retrying.
    echo After fixing remote access, push the branch and tag to origin. Do not delete the tag blindly.
    popd
    exit /b 1
)

echo.
echo Release tag %MOVIEX_TAG% was pushed. GitHub Actions will build and publish the release assets.
echo Local Windows installers are in APP\target\release\bundle\.
popd
exit /b 0

:build_failed
popd
:failed
popd
echo Release preparation failed. No automatic reset or cleanup was performed.
exit /b 1
