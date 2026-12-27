using System.ComponentModel;
using Terraria.ModLoader.Config;

namespace AkashicGrimoire;

public class AkashicConfig : ModConfig
{
    public override ConfigScope Mode => ConfigScope.ClientSide;

    [DefaultValue(true)]
    public bool PreferChinese { get; set; } = true;
}
