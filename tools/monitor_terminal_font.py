# Original YMCC terminal-style HUD bitmap outlines. Run with fontTools to
# regenerate the inline WOFF shared by Vue and the standalone HUD bundle.
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from base64 import b64encode
from io import BytesIO
import re

rows = dict(zip("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ", """
0e11131519110e 040c040404040e 0e11010204081f 1f02040601110e 02060a121f0202
1f10101e01011e 0608101e11110e 1f110102040808 0e11110e11110e 0e11110f01020c
0e11111f111111 1e11111e11111e 0e11101010110e 1c12111111121c 1f10101e10101f
1f10101e101010 0e11101711110f 1111111f111111 0e04040404040e 0702020212120c
11121418141211 1010101010101f 111b1515111111 11191513111111 0e11111111110e
1e11111e101010 0e11111115120d 1e11111e141211 0f10100e01011e 1f040404040404
1111111111110e 11111111110a04 1111111515150a 11110a040a1111 11110a04040404
1f01020408101f
""".split()))
rows.update({" ":"00000000000000",".":"00000000000606",":":"00060600060600",
"-":"0000001f000000","—":"0000001f000000","%":"19190204081313","°":"0c120c00000000",
"/":"01010204081010","+":"0004041f040400","|":"04040404040404","≈":"00091600091600",
"o":"00000e1111110e","w":"0000111115150a","s":"00000f100e011e","m":"00001a15151515",
"z":"00001f0204081f","h":"10101e11111111","!":"04040404040004"})
assert len(rows)>=54 and all(len(v)==14 for v in rows.values())
font=FontBuilder(1000,isTTF=True)
cmap={ord(k):'uni%04X'%ord(k) for k in rows}
font.setupGlyphOrder(['.notdef',*cmap.values()])
font.setupCharacterMap(cmap)
glyphs={'.notdef':TTGlyphPen(None).glyph()}
for ch,pattern in rows.items():
    pen=TTGlyphPen(None)
    for j,bits in enumerate(bytes.fromhex(pattern)):
        for span in re.finditer('1+',format(bits,'05b')):
            x,r=span.start()*100+15,span.end()*100+52
            y=(6-j)*100
            for point in [(x,y),(x,y+100),(r,y+100),(r,y)]:
                (pen.moveTo if point==(x,y) else pen.lineTo)(point)
            pen.closePath()
    glyphs[cmap[ord(ch)]]=pen.glyph()
font.setupGlyf(glyphs)
font.setupHorizontalMetrics({n:(600,getattr(g,'xMin',0)) for n,g in glyphs.items()})
font.setupHorizontalHeader(ascent=825,descent=-175)
font.setupNameTable(dict(familyName='YMCC Terminal',styleName='Bold',fullName='YMCC Terminal Bold',psName='YMCC-Terminal-Bold'))
font.setupOS2(sTypoAscender=825,sTypoDescender=-175,usWinAscent=825,usWinDescent=175,usWeightClass=700)
font.setupPost(isFixedPitch=1)
font.font.recalcTimestamp=False
font.font['head'].created=font.font['head'].modified=3800000000
font.font.flavor='woff'
out=BytesIO()
font.save(out)
css="@font-face{font-family:'YMCC Terminal';font-weight:700;font-display:swap;src:url(data:font/woff;base64,"+b64encode(out.getvalue()).decode()+") format('woff');}"
target=Path(__file__).resolve().parents[1]/'src/components/MonitorHudTemplate.vue'
data=target.read_bytes()
data=re.sub(rb"@font-face\{font-family:'YMCC Terminal';[^\r\n]*\r?\n",b'',data)
target.write_bytes(data.replace(b'<style scoped>',b'<style scoped>\n'+css.encode(),1))
