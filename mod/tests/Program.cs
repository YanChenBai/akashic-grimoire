using System;
using System.Collections.Generic;
using AkashicGrimoire;

if (args is ["preview", var file])
{
    HudTests.Preview(file);
    return;
}

var stock = new Dictionary<int,long> { [1] = 1, [2] = 3, [4] = 2 };
Ingredient[] items = [new(1,"bar",4), new(2,"ore",2), new(4,"gem",2), new(5,"crystal",3)];
Smelt recipe = new(2, [new(2,"ore",3), new(3,"fuel",1)]);
GatheringPlan Build(string? preferred = null) => GatheringPlan.Build(items,
    type => stock.GetValueOrDefault(type), mat => mat.Type == 1 ? recipe : null,
    mat => mat.Type is 2 or 4 or 5 ? mat.Name : null, preferred);
void Check(bool ok, string name)
{
    if (!ok) throw new Exception(name);
    Console.WriteLine("PASS " + name);
}

var plan = Build();
Check(plan.Current is { Item.Count: 8, Have: 3 }, "existing bars, batch yield and shared ore stock");
Check(plan.Missing.Count == 1 && plan.Missing[0].Item.Count == 2, "secondary ingredient");
plan.Cycle(-1);
Check(plan.Current?.OreId == "crystal", "previous wraps");
plan.Cycle(1);
Check(plan.Current?.OreId == "ore", "next wraps");
Check(Build("crystal").Current?.OreId == "crystal", "manual selection");
stock[2] = 8;
plan = Build("ore");
Check(plan.Current?.OreId == "crystal" && plan.PendingMinerals == 1, "auto skip completed minerals");
stock[5] = 3;
plan = Build("crystal");
Check(plan.Current == null && plan.Missing.Count == 1, "hide map with ordinary materials remaining");
stock[3] = 2;
plan = Build();
Check(plan.Ready == plan.Total && plan.NeedsSmelting, "ready to smelt");
stock[1] = 4;
stock[2] = 2;
plan = Build();
Check(!plan.NeedsSmelting && plan.Ready == plan.Total, "finished bars replace raw ore");

OreTests.Run(Check);
HudTests.Run(Check);
MapTests.Run(Check);
BookTests.Run(Check);
KeyTests.Run(Check);
CropTests.Run(Check);
BossTests.Run(Check);
RecipeTests.Run(Check);
BiomeTests.Run(Check);
FogTests.Run(Check);
