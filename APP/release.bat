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
set "REBUILD_ASSETS="
if /I "%~1"=="--rebuild-assets" goto :rebuild_arguments
set "MOVIEX_TAG=%~1"
if not defined MOVIEX_TAG set /p "MOVIEX_TAG=Release tag (for example v1.2.3): "
goto :validate_tag

:rebuild_arguments
set "REBUILD_ASSETS=1"
set "MOVIEX_TAG=%~2"
if not defined MOVIEX_TAG (
    echo Usage: APP\release.bat --rebuild-assets v1.2.3
    exit /b 1
)

:validate_tag
powershell.exe -NoProfile -Command "if ($env:MOVIEX_TAG -notmatch '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$') { exit 1 }"
if errorlevel 1 (
    echo Invalid version. Use vMAJOR.MINOR.PATCH, optionally with a prerelease suffix.
    exit /b 1
)
if defined REBUILD_ASSETS goto :rebuild_existing_assets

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
where npm >nul 2>&1
if errorlevel 1 (
    echo npm is required. Install Node.js with npm and make sure npm is available in PATH.
    exit /b 1
)

set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if not exist "%VSWHERE%" (
    echo Visual Studio Build Tools with the C++ workload and Windows SDK are required.
    echo Install Visual Studio Build Tools with the "Desktop development with C++" workload.
    exit /b 1
)
set "VSINSTALL="
for /f "usebackq tokens=*" %%I in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSINSTALL=%%I"
if not defined VSINSTALL (
    echo Visual Studio Build Tools with the C++ workload and Windows SDK are required.
    echo Install Visual Studio Build Tools with the "Desktop development with C++" workload.
    exit /b 1
)
call "%VSINSTALL%\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 >nul
if errorlevel 1 (
    echo Could not initialize the Visual Studio C++ build environment.
    exit /b 1
)
where link.exe >nul 2>&1
if errorlevel 1 (
    echo The Visual Studio C++ linker link.exe is unavailable.
    exit /b 1
)
where rc.exe >nul 2>&1
if errorlevel 1 (
    echo The Windows SDK resource compiler rc.exe is unavailable.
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

set "UPSTREAM="
for /f "delims=" %%U in ('git rev-parse --abbrev-ref --symbolic-full-name "@{upstream}" 2^>nul') do set "UPSTREAM=%%U"
if not defined UPSTREAM (
    popd
    echo The current branch must track a branch on origin before releasing.
    exit /b 1
)
if /I not "%UPSTREAM%"=="origin/%BRANCH%" (
    popd
    echo The current branch must track origin/%BRANCH%.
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
if defined DIRTY_WORKTREE (
    popd
    echo The working tree must be clean. Commit or stash changes before releasing.
    exit /b 1
)

git show-ref --verify --quiet "refs/tags/%MOVIEX_TAG%"
if not errorlevel 1 (
    popd
    echo Release tag %MOVIEX_TAG% already exists locally. Existing tags are never replaced.
    exit /b 1
)

git fetch --prune origin
if errorlevel 1 (
    popd
    echo Could not fetch the latest origin branches.
    exit /b 1
)
git fetch --tags origin
if errorlevel 1 (
    popd
    echo Could not fetch origin tags.
    exit /b 1
)

powershell.exe -NoProfile -Command "$counts = git rev-list --left-right --count 'HEAD...@{upstream}'; if ($LASTEXITCODE -ne 0 -or $counts -notmatch '^\d+\s+0$') { exit 1 }"
if errorlevel 1 (
    popd
    echo The current branch is behind or diverged from origin. Pull or rebase before releasing.
    exit /b 1
)

git show-ref --verify --quiet "refs/tags/%MOVIEX_TAG%"
if not errorlevel 1 (
    popd
    echo Release tag %MOVIEX_TAG% already exists on origin. Existing tags are never replaced.
    exit /b 1
)

echo.
echo This will update only the MovieX Connect version files, run Rust and Node tests,
echo build Windows installers, create a release-version commit and a new annotated tag,
echo then atomically push the current branch and tag to origin.
echo Any local commits ahead of origin will be included in that push.
echo It will not stage or commit unrelated files and will never overwrite an existing tag.
choice /c YN /n /m "Continue? [Y/N] "
if errorlevel 2 (
    popd
    echo Release cancelled.
    exit /b 1
)

cargo tauri --version 2>&1 | findstr /r /c:"tauri-cli 2\." >nul
if errorlevel 1 (
    echo Installing or updating the Tauri v2 CLI...
    cargo install tauri-cli --version "^2" --locked --force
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
git add -- APP/Cargo.toml APP/Cargo.lock APP/tauri.conf.json
if errorlevel 1 goto :failed
git diff --cached --quiet
if errorlevel 2 goto :failed
if errorlevel 1 (
    git commit -m "Release MovieX Connect %MOVIEX_TAG%" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
    if errorlevel 1 goto :failed
) else (
    echo Version files already match %MOVIEX_TAG%; no release commit is needed.
)

git show-ref --verify --quiet "refs/tags/%MOVIEX_TAG%"
if not errorlevel 1 (
    echo Release tag %MOVIEX_TAG% appeared during the build. No existing tag was changed.
    goto :failed
)
git tag -a "%MOVIEX_TAG%" -m "MovieX Connect %MOVIEX_TAG%"
if errorlevel 1 goto :failed
git push --atomic origin "HEAD:refs/heads/%BRANCH%" "refs/tags/%MOVIEX_TAG%"
if errorlevel 1 (
    echo Push failed. The local release commit and tag were kept; inspect Git status before retrying.
    echo No remote tag was deleted or overwritten.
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

:rebuild_existing_assets
where gh >nul 2>&1
if errorlevel 1 (
    echo GitHub CLI is required to rebuild assets for an existing release.
    exit /b 1
)
gh auth status >nul 2>&1
if errorlevel 1 (
    echo Sign in to GitHub CLI first with: gh auth login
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
    echo This folder is not inside a Git repository.
    exit /b 1
)
gh release view "%MOVIEX_TAG%" --repo Alex11e/moviex.elementalhost.eu-app >nul 2>&1
if errorlevel 1 (
    popd
    echo GitHub release %MOVIEX_TAG% was not found. Existing releases only can be rebuilt.
    exit /b 1
)
echo.
echo This will keep tag %MOVIEX_TAG% unchanged and dispatch the GitHub release workflow.
echo Existing assets with matching names will be replaced by the workflow.
choice /c YN /n /m "Rebuild assets for %MOVIEX_TAG%? [Y/N] "
if errorlevel 2 (
    popd
    echo Asset rebuild cancelled.
    exit /b 1
)
gh workflow run release.yml --repo Alex11e/moviex.elementalhost.eu-app --ref main --field release_tag=%MOVIEX_TAG%
if errorlevel 1 (
    popd
    echo Could not dispatch the release workflow.
    exit /b 1
)
echo Asset rebuild workflow queued for %MOVIEX_TAG%. The tag was not changed.
popd
exit /b 0
