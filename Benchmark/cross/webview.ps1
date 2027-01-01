# Standalone WebView2 host. The Tauri data directory and WebView profile are never shared.
param([string]$Sdk = $env:BANBU_WEBVIEW_SDK)
$ErrorActionPreference = 'Stop'
if (-not $Sdk) {
    $Sdk = Join-Path $env:ProgramFiles 'Microsoft Office\root\Office16\ADDINS\Microsoft Power Query for Excel Integrated\bin'
}
$env:PATH = "$Sdk;$env:PATH"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Path (Join-Path $Sdk 'Microsoft.Web.WebView2.Core.dll')
Add-Type -Path (Join-Path $Sdk 'Microsoft.Web.WebView2.WinForms.dll')
$form = New-Object Windows.Forms.Form
$form.ShowInTaskbar = $false
$form.StartPosition = 'Manual'
$form.Location = New-Object Drawing.Point(-3000,-3000)
$form.Width = 640
$form.Height = 440
$view = New-Object Microsoft.Web.WebView2.WinForms.WebView2
$view.Dock = 'Fill'
$form.Controls.Add($view)
$view.add_CoreWebView2InitializationCompleted({
    param($sender,$event)
    if (-not $event.IsSuccess) {
        Write-Error $event.InitializationException
        $form.Close()
        return
    }
    $view.CoreWebView2.SetVirtualHostNameToFolderMapping('bench.test',$env:BANBU_WEBROOT,[Microsoft.Web.WebView2.Core.CoreWebView2HostResourceAccessKind]::DenyCors)
    $view.CoreWebView2.Navigate('https://bench.test/index.html')
})
$form.add_Shown({ [void]$view.EnsureCoreWebView2Async($null) })
[Windows.Forms.Application]::Run($form)
