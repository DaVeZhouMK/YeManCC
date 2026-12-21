#pragma once
// Inside screenpads. Steam Deck sd_button_steam.svg / sd_button_aux.svg:
// foreground contours in the original 32-unit space, without the opaque base.
// Match SteamMenuKey.vue. Only rasterize on a button artwork cache miss.
inline bool drawSteamMenuKey(OutlineBitmap& art,bool quickAccess) {
    const int width=art.width,height=art.height;
    const double scale=std::min(width*.90/32.0,height/19.2);
    // Supersample the small ink band, not the whole overlay. GDI's default
    // alternate fill preserves the inner counter of the A.
    constexpr int aa=8;
    const int top=std::max(0,(int)std::floor(height*.5-scale*2.3)-1);
    const int rows=height-2*top;
    OutlineBitmap mask;
    if(!allocatePressBitmap(mask,width*aa,rows*aa))return false;
    const auto dc=mask.dc;
    const auto px=[&](double x){return (int)std::lround((width*.5+(x-16)*scale)*aa);};
    const auto py=[&](double y){return (int)std::lround((rows*.5+(y-16)*scale)*aa);};
    bool ok=BeginPath(dc)!=FALSE;
    if(quickAccess){
        for(double x:{8.88886,15.9999,23.111})
            ok=ok && Ellipse(dc,px(x-1.77778),py(14.25),px(x+1.77778),py(17.75));
    }else{
        const auto move=[&](double x,double y){ok=ok && MoveToEx(dc,px(x),py(y),nullptr);};
        const auto line=[&](double x,double y){ok=ok && LineTo(dc,px(x),py(y));};
        const auto curve=[&](double a,double b,double c,double e,double x,double y){
            const POINT points[]={{px(a),py(b)},{px(c),py(e)},{px(x),py(y)}};
            ok=ok && PolyBezierTo(dc,points,3);
        };
        const auto close=[&](){ok=ok && CloseFigure(dc);};
        // SVG path commands, with H/V expanded to straight segments.
        move(6.9764,13.8333);
        curve(7.24904,13.8333,7.50056,13.8733,7.73096,13.9533);
        curve(7.96136,14.0333,8.15528,14.1313,8.31272,14.2473);
        line(7.9556,14.9073);
        curve(7.81352,14.8033,7.65416,14.7193,7.47752,14.6553);
        curve(7.30472,14.5913,7.1396,14.5593,6.98216,14.5593);
        curve(6.79016,14.5593,6.6404,14.6013,6.53288,14.6853);
        curve(6.42536,14.7653,6.3716,14.8773,6.3716,15.0213);
        curve(6.3716,15.1653,6.43496,15.2793,6.56168,15.3633);
        curve(6.6884,15.4433,6.88232,15.5313,7.14344,15.6273);
        curve(7.41224,15.7273,7.62728,15.8193,7.78856,15.9033);
        curve(7.94984,15.9873,8.09,16.1113,8.20904,16.2753);
        curve(8.33192,16.4353,8.39336,16.6413,8.39336,16.8933);
        curve(8.39336,17.1613,8.32616,17.3933,8.19176,17.5893);
        curve(8.0612,17.7853,7.87688,17.9373,7.6388,18.0453);
        curve(7.40072,18.1493,7.12808,18.2013,6.82088,18.2013);
        curve(6.57128,18.2013,6.31592,18.1673,6.0548,18.0993);
        curve(5.79752,18.0273,5.57096,17.9313,5.37512,17.8113);
        line(5.64008,17.0793);
        curve(5.8244,17.1833,6.01832,17.2673,6.22184,17.3313);
        curve(6.4292,17.3913,6.63272,17.4213,6.8324,17.4213);
        curve(7.05128,17.4213,7.21448,17.3773,7.322,17.2893);
        curve(7.43336,17.2013,7.48904,17.0853,7.48904,16.9413);
        curve(7.48904,16.7973,7.42952,16.6853,7.31048,16.6053);
        curve(7.19144,16.5253,7.00904,16.4433,6.76328,16.3593);
        curve(6.4868,16.2673,6.26408,16.1793,6.09512,16.0953);
        curve(5.92616,16.0073,5.78024,15.8813,5.65736,15.7173);
        curve(5.53832,15.5493,5.4788,15.3313,5.4788,15.0633);
        curve(5.4788,14.8153,5.54024,14.5993,5.66312,14.4153);
        curve(5.78984,14.2273,5.96648,14.0833,6.19304,13.9833);
        curve(6.4196,13.8833,6.68072,13.8333,6.9764,13.8333);
        close();
        move(11.2796,18.1293);
        line(10.4329,18.1293);
        line(10.4329,14.6853);
        line(9.21176,14.6853);
        line(9.21176,13.9293);
        line(12.5007,13.9293);
        line(12.5007,14.6853);
        line(11.2796,14.6853);
        line(11.2796,18.1293);
        close();
        move(13.5408,13.9293);
        line(16.2595,13.9293);
        line(16.2595,14.6793);
        line(14.3875,14.6793);
        line(14.3875,15.6273);
        line(16.0003,15.6273);
        line(16.0003,16.3833);
        line(14.3875,16.3833);
        line(14.3875,17.3673);
        line(16.2595,17.3673);
        line(16.2595,18.1293);
        line(13.5408,18.1293);
        line(13.5408,13.9293);
        close();
        move(21.0747,18.1293);
        line(20.1588,18.1293);
        line(19.8824,17.3133);
        line(18.3041,17.3133);
        line(18.0392,18.1293);
        line(17.1579,18.1293);
        line(18.667,13.9293);
        line(19.5195,13.9293);
        line(21.0747,18.1293);
        close();
        move(19.0875,14.9313);
        line(18.5345,16.6113);
        line(19.652,16.6113);
        line(19.0875,14.9313);
        close();
        move(24.2717,16.9113);
        line(25.5274,13.9293);
        line(26.3856,13.9293);
        line(26.3856,18.1293);
        line(25.5734,18.1293);
        line(25.5734,15.4593);
        line(24.4906,18.0093);
        line(23.9779,18.0093);
        line(22.872,15.4893);
        line(22.872,18.1293);
        line(22.1002,18.1293);
        line(22.1002,13.9293);
        line(22.9123,13.9293);
        line(24.2717,16.9113);
        close();
    }
    // A new memory DC uses the stock white brush.
    if(!ok || !EndPath(dc) || !FillPath(dc) || !GdiFlush()){
        windowError=ERROR_INVALID_DATA;return false;
    }
    for(int y=0;y<rows;++y)for(int x=0;x<width;++x){
        unsigned sum=0;
        for(int j=0;j<aa;++j){
            const auto* row=mask.pixels+(size_t)(y*aa+j)*mask.width+x*aa;
            for(int i=0;i<aa;++i)sum+=row[i]&255;
        }
        art.pixels[(size_t)(top+y)*width+x]=((sum+aa*aa/2)/(aa*aa))*0x01010101u;
    }
    return true;
}
