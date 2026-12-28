using System.ComponentModel;
using Terraria;
using Terraria.ModLoader.Config;

namespace AkashicGrimoire;

public class AkashicConfig : ModConfig
{
    public override ConfigScope Mode => ConfigScope.ClientSide;

    [DefaultValue(true)]
    public bool ShowCoordinates { get; set; } = true;

    [DefaultValue(true)]
    public bool ShareExploration { get; set; } = true;

    [DefaultValue(100)]
    [Range(50, 150)]
    [Increment(5)]
    [Slider]
    public int BookScale { get; set; } = 100;

    [DefaultValue(true)]
    public bool PreferChinese { get; set; } = true;

    public override void OnChanged()
    {
        // 读设置时也会调用，那时还没进世界
        if (!Main.gameMenu) AkashicFog.Join();
    }
}
