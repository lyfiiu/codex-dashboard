# The launcher can run before the app has a page to host a dialog.
function New-DashboardNotice {
    param([string]$Title, [string]$Message, [switch]$Dark)
    Add-Type -AssemblyName PresentationFramework
    $surface='#FFFFFF'; $ink='#191919'; $muted='#686868'; $edge='#E7E7E7'; $hover='#10000000'
    if($Dark){$surface='#303030'; $ink='#F3F3F3'; $muted='#BEBEBE'; $edge='#424242'; $hover='#1CFFFFFF'}
    $xaml=@"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
    xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
    WindowStyle="None" AllowsTransparency="True" Background="Transparent"
    WindowStartupLocation="CenterScreen" ResizeMode="NoResize" SizeToContent="Height"
    Width="484" ShowInTaskbar="False" ShowActivated="True" Topmost="True" Title="Codex Dashboard"
    UseLayoutRounding="True" TextOptions.TextFormattingMode="Display"
    FontFamily="Segoe UI, Microsoft YaHei UI" FontSize="14" Foreground="$ink">
  <Window.Resources>
    <Style TargetType="{x:Type Button}">
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="{x:Type Button}">
            <Border Name="cap" CornerRadius="19" Background="{TemplateBinding Background}" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="cap" Property="Opacity" Value=".86"/></Trigger>
              <Trigger Property="IsPressed" Value="True"><Setter TargetName="cap" Property="Opacity" Value=".7"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>
  <Border Margin="32" Background="$surface" BorderBrush="$edge" BorderThickness="1" CornerRadius="21" Padding="24,22">
    <Border.Effect><DropShadowEffect BlurRadius="28" ShadowDepth="5" Direction="270" Opacity=".22"/></Border.Effect>
    <StackPanel>
      <DockPanel Name="Header">
        <Button Name="Dismiss" DockPanel.Dock="Right" Width="30" Height="30" Margin="7,-4,-7,-4"
                Background="Transparent" AutomationProperties.Name="关闭" IsCancel="True">
          <Path Stroke="$muted" StrokeThickness="1.5" StrokeStartLineCap="Round" StrokeEndLineCap="Round"
                Data="M 0,0 L 9,9 M 9,0 L 0,9"/>
        </Button>
        <TextBlock Name="Heading" FontWeight="SemiBold" FontSize="18" TextWrapping="Wrap" VerticalAlignment="Center"/>
      </DockPanel>
      <ScrollViewer Margin="0,14,0,0" MaxHeight="200" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled">
        <TextBlock Name="Detail" TextWrapping="Wrap" LineHeight="23"/>
      </ScrollViewer>
      <Button Name="Okay" Background="$ink" Foreground="$surface" FontSize="13.5" FontWeight="SemiBold" Padding="17,0"
              Height="36" HorizontalAlignment="Right" Margin="0,21,0,0" Content="知道了" IsDefault="True"/>
    </StackPanel>
  </Border>
</Window>
"@
    $window=[Windows.Markup.XamlReader]::Parse($xaml)
    $window.FindName('Heading').Text=$Title
    $window.FindName('Detail').Text=$Message
    $window.FindName('Header').Add_MouseLeftButtonDown({
        param($sender,$event)
        if(!$event.Handled){[Windows.Window]::GetWindow($sender).DragMove()}
    })
    $window.FindName('Okay').Add_Click({param($sender,$event) [Windows.Window]::GetWindow($sender).Close()})
    $window.FindName('Dismiss').Add_Click({param($sender,$event) [Windows.Window]::GetWindow($sender).Close()})
    $window.FindName('Dismiss').Add_MouseEnter({param($sender,$event) $sender.Background=$hover}.GetNewClosure())
    $window.FindName('Dismiss').Add_MouseLeave({param($sender,$event) $sender.Background='Transparent'})
    $window.Add_ContentRendered({
        param($sender,$event)
        [void]$sender.Activate()
        [void]$sender.FindName('Okay').Focus()
    })
    return $window
}

function Show-DashboardNotice {
    param([string]$Message,[string]$Title='无法启动 Codex Dashboard',[IntPtr]$ParentHandle=[IntPtr]::Zero)
    $key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
    $dark=(Get-ItemProperty -Path $key -Name AppsUseLightTheme -ErrorAction SilentlyContinue).AppsUseLightTheme -eq 0
    $window=New-DashboardNotice -Title $Title -Message $Message -Dark:$dark
    if($ParentHandle -ne [IntPtr]::Zero){
        try{
            $helper=[Windows.Interop.WindowInteropHelper]::new($window)
            $helper.Owner=$ParentHandle
            $window.WindowStartupLocation='CenterOwner'
        }catch{$window.WindowStartupLocation='CenterScreen'}
    }
    [void]$window.ShowDialog()
}
