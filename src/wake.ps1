$ErrorActionPreference = 'Stop'
$service = New-Object -ComObject Schedule.Service
$service.Connect()
$folder = $service.GetFolder('\')
$who = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$name = 'Stratacode-' + $env:STRATA_PROFILE_ID
$exe = $env:STRATA_PROGRAM
$arguments = '--due "' + $env:STRATA_PROFILE + '"'
$existing = $null
try { $existing = $folder.GetTask($name) }
catch { if ($_.Exception.HResult -ne -2147024894) { throw } }
if ($existing) {
    $previous = $existing.Definition
    if ($previous.RegistrationInfo.Description -ne 'Stratacode scheduled tasks' -or
        $previous.Actions.Count -ne 1 -or $previous.Actions.Item(1).Path -ne $exe -or
        $previous.Actions.Item(1).Arguments -ne $arguments -or $previous.Principal.RunLevel -ne 0) {
        throw 'An unrelated or relocated Windows task already uses the name.'
    }
}
switch ($env:STRATA_OPERATION) {
    'enable' {
        if (!$existing) {
            $definition = $service.NewTask(0)
            $definition.RegistrationInfo.Description = 'Stratacode scheduled tasks'
            $definition.Principal.UserId = $who
            $definition.Principal.LogonType = 3
            $definition.Principal.RunLevel = 0
            $definition.Settings.StartWhenAvailable = $true
            $definition.Settings.DisallowStartIfOnBatteries = $false
            $definition.Settings.StopIfGoingOnBatteries = $false
            $definition.Settings.MultipleInstances = 2
            # The owner may become an interactive window while a task runs.
            $definition.Settings.ExecutionTimeLimit = 'PT0S'
            $trigger = $definition.Triggers.Create(1)
            $trigger.StartBoundary = (Get-Date).AddSeconds(12).ToString('yyyy-MM-ddTHH:mm:ss')
            $trigger.Repetition.Interval = 'PT1M'
            $action = $definition.Actions.Create(0)
            $action.Path = $exe
            $action.Arguments = $arguments
            $existing = $folder.RegisterTaskDefinition($name,$definition,2,$who,$null,3)
        }
        $existing.Enabled = $true
    }
    'disable' {
        if ($existing) { $folder.DeleteTask($name,0) }
        'off'
        return
    }
    'status' {}
    default { throw 'Unknown operation' }
}
if (!$existing -or !$existing.Enabled) { 'off' }
elseif ($existing.LastTaskResult -notin 0,267009,267011,267014) { 'failed' }
else { 'on' }
