using System;
using AkashicGrimoire;

static class BookTests
{
    private const int Width = 1080, Height = 760;

    public static void Run(Action<bool, string> check)
    {
        (int W, int H)[] screens = [(1024, 768), (1280, 720), (1366, 768), (1600, 900), (1920, 1080), (1920, 1200), (2560, 1080), (2560, 1440), (3440, 1440), (3840, 2160), (5120, 1440)];
        double worstAspect = 0, worstHit = 0;
        bool inside = true, centered = true, ordered = true;
        foreach (var (w, h) in screens)
            for (float ui = 1; ui <= 2; ui += .25f)
            {
                var view = new BookViewport(w, h, Width, Height, ui);
                int last = 0;
                for (int zoom = 50; zoom <= 150; zoom += 5)
                {
                    var book = view.Bounds(zoom);
                    inside &= book.X >= 0 && book.Y >= 0 && book.Right <= w && book.Bottom <= h;
                    centered &= Math.Abs(book.X + book.Right - w) <= 1 && Math.Abs(book.Y + book.Bottom - h) <= 1;
                    ordered &= book.Width >= last;
                    last = book.Width;
                    double scaleX = book.Width / (double)Width, scaleY = book.Height / (double)Height;
                    worstAspect = Math.Max(worstAspect, Math.Abs(scaleX / scaleY - 1));
                    // 书页上任意一点画到屏幕，再从那个像素点回来，误差不超过半个屏幕像素
                    for (int i = 0; i <= 20; i++)
                    {
                        double x = i * Width / 20.0, y = i * Height / 20.0;
                        int sx = (int)Math.Floor(book.X + x * scaleX), sy = (int)Math.Floor(book.Y + y * scaleY);
                        var page = view.ToPage(book, sx, sy);
                        worstHit = Math.Max(worstHit, Math.Max(Math.Abs(page.X - x) * scaleX, Math.Abs(page.Y - y) * scaleY));
                    }
                }
            }
        check(inside && centered, "book stays centered inside every screen");
        check(ordered, "a larger zoom never shrinks the book");
        check(worstAspect < .002, $"book keeps its proportions (worst {worstAspect:P2})");
        check(worstHit < .51, $"clicks land where the page is drawn (worst {worstHit:F2} px)");
    }
}
