# Иллюстрации для репозитория

| Файл | Назначение |
|---|---|
| `banner.svg` | Баннер README: название, назначение и условия включения операций. |
| `logo.svg`, `logo-512.png`, `favicon.svg` | Собственная эмблема проекта в векторном, растровом и компактном вариантах. |
| `flow.svg` | От локального выбора операций и проверки пина до вызова службы. |
| `architecture.svg` | Клиент, локальное ядро, служба и контроллеры. |
| `operations-map.svg` | 156 имён SDK по доменам и рискам; источники: [каталог](../docs/ru/catalog.md) и [матрица](../docs/ru/implementation-matrix.md). |
| `verification.svg` | Сводка [лабораторной проверки](../docs/ru/verification.md): для каждой версии SOAP — 147 подтверждено в проверенных сценариях, 7 условно, 2 не вызывались. PNG-версии нет. |
| `social-preview.svg`, `social-preview.png` | Обложка GitHub Social Preview (1280 × 640). |
| `third-party/parsec-logo.svg`, `third-party/README.md` | Исходный логотип Parsec и [сведения об использовании](third-party/README.md). Логотип обозначает совместимость, а не связь проекта с производителем. |

## Как заново получить PNG

Из корня репозитория в PowerShell. Нужен установленный Google Chrome; при
необходимости укажите его путь в `$chrome`. Рендеринг использует только локальные
SVG, без скриптов и внешних ресурсов. Выходные PNG перезаписываются.

```powershell
$chrome = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'
$assets = (Resolve-Path assets).Path
$profile = Join-Path ([System.IO.Path]::GetTempPath()) "pn3-assets-$([guid]::NewGuid())"
try {
  foreach ($job in @(
    @{Svg='logo.svg'; Png='logo-512.png'; Size='512,512'},
    @{Svg='social-preview.svg'; Png='social-preview.png'; Size='1280,640'}
  )) {
    $src = [uri](Join-Path $assets $job.Svg)
    $dst = Join-Path $assets $job.Png
    $args = @('--headless=new', "--user-data-dir=`"$profile`"",
      "--screenshot=`"$dst`"", "--window-size=$($job.Size)", '--hide-scrollbars',
      $src.AbsoluteUri)
    $process = Start-Process -FilePath $chrome -ArgumentList $args -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "Chrome: exit code $($process.ExitCode)" }
  }
} finally {
  if (Test-Path -LiteralPath $profile) {
    Remove-Item -LiteralPath $profile -Recurse -Force
  }
}
```

После рендеринга проверьте размеры: 512 × 512 и 1280 × 640 соответственно.
`social-preview.png` должен быть меньше 1 МБ.
