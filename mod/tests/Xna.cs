// 游戏自带的几个基础类型。测试只用到这些，不必引用整个引擎。
using System;

namespace Microsoft.Xna.Framework;

public readonly record struct Point(int X, int Y);
public readonly record struct Vector2(float X, float Y);

public readonly record struct Color(int R, int G, int B, int A = 255);

public readonly record struct Rectangle(int X, int Y, int Width, int Height)
{
    public int Right => X + Width;
    public int Bottom => Y + Height;
    public bool Contains(int x, int y) => x >= X && x < Right && y >= Y && y < Bottom;
    public bool Contains(Point point) => Contains(point.X, point.Y);
    public bool Contains(Rectangle other) => other.X >= X && other.Right <= Right && other.Y >= Y && other.Bottom <= Bottom;
    public bool Intersects(Rectangle other) => other.X < Right && X < other.Right && other.Y < Bottom && Y < other.Bottom;
}
