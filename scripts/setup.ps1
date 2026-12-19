# ChosView installer for Windows (PowerShell 7+). Idempotent.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

foreach ($cmd in 'node', 'pnpm', 'uv', 'docker') {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "Missing $cmd. See docs/installation.md" }
}

function New-Secret([int]$bytes) { -join ((1..$bytes) | ForEach-Object { '{0:x2}' -f (Get-Random -Max 256) }) }

if (-not (Test-Path .env)) {
  $pw = New-Secret 16; $salt = New-Secret 32; $admin = New-Secret 12; $engine = New-Secret 24
  (Get-Content .env.example) `
    -replace '^POSTGRES_PASSWORD=.*', "POSTGRES_PASSWORD=$pw" `
    -replace '^DATABASE_URL=.*', "DATABASE_URL=postgres://chosview:$pw@localhost:5432/chosview" `
    -replace '^CHOSVIEW_HASH_SALT=.*', "CHOSVIEW_HASH_SALT=$salt" `
    -replace '^CHOSVIEW_ADMIN_PASSWORD=.*', "CHOSVIEW_ADMIN_PASSWORD=$admin" `
    -replace '^FORENSIC_ENGINE_TOKEN=.*', "FORENSIC_ENGINE_TOKEN=$engine" | Set-Content .env
  Write-Host "Created .env with random secrets. Operator password: $admin"
}

pnpm install --frozen-lockfile
Push-Location services/forensic-engine; uv sync --frozen; Pop-Location
docker compose up -d postgres
Start-Sleep -Seconds 5
Get-Content .env | Where-Object { $_ -match '^\s*[A-Z0-9_]+=' } | ForEach-Object { $k, $v = $_ -split '=', 2; [Environment]::SetEnvironmentVariable($k.Trim(), $v) }
pnpm db:migrate
Write-Host "Ready. Add credentials to .env (docs/credentials.md), then: pnpm dev   (or: pnpm dev -- --sim)"
