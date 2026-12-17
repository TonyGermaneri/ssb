"""The Voyage fleet. Each design has three navigation arrays and a bank of engines."""
from math import pi, sin, cos, tau


def night_shift(s):
    b, lathe, tube = s.box, s.lathe, s.pipe
    s.group = 'Reactor and thrust frame'
    s.part = '3.fx Reactor casing'
    b((-68,0,1),(380,95,106),'gun',5)
    # Two banks at different depths. The forward bank occludes the far exhaust.
    for y in (45,-45):
        for z in (-41,35):
            s.part = '3.grain Upper drives' if z > 0 else '3.pitch Lower drives'
            s.nozzle((-324,y,z),36,'steel','argon')
    s.both_sides = True
    s.part = '3.texture Coolant pipes'
    for z in (-68,-6,65):
        for j in range(4):
            a = z + (j-2)*2.8
            tube([(-289,-57,a),(-271,-75,a),(-243,-75,a),(-222,-89,a+13),(-193,-89,a+13)],1.19,
                 'copper' if j==2 else 'steel')
    s.part = '3.fx'
    s.hull([(-232,83,89,0),(-212,102,102,0),(-139,102,102,0),(-123,76,84,0)],'slate',8,1.4)
    s.part = '3.perform Reactor access'
    b((-175,-95,0),(77,8,86),'coal',1)
    s.panels(-176,-99,0,72,81,11,8)
    s.part = '3.garden Thrust frame'
    for x in (-217,-208,-151,-137):
        b((x,-99,0),(6,7,91),'hull',.7)
        for z in (-43,43):
            b((x,-98,z),(9,11,15),'steel',.6)
    s.part = '3.echo Observation decks'
    for z in (-37,36):
        b((-180,-105,z),(54,5,12),'slate',.6)
        s.windows(-201,-108,z,11)
    s.part = '3.texture'
    for z in (-18,22):
        for i in range(3):
            tube([(-238,-76,z+i*3),(-215,-106,z+i*3),(-171,-106,z+i*3)],1.15,'steel')
    s.part = '3.perform'
    s.lamp(2,1,(-162,-107,22),'white')
    s.lamp(2,2,(-203,-67,-82))
    s.light((-201,-116,38),'argon',1050,4)
    # Elevated refinery stack with a weathered orange band and perimeter rail.
    s.group = 'Coolant towers'
    s.part = '3.lfo Coolant tower'
    lathe((-172,1,80),[(0,44),(12,44),(15,40),(35,37),(54,34),(79,30),(80,32),
          (85,32),(86,28),(83,26),(82,5)],
          ['gun','steel','slate','rust','hull','steel','gun','hull','coal','coal'],'Z')
    for i in range(28):
        a = i*tau/28
        def pt(r,z): return (-172+r*cos(a),1+r*sin(a),z)
        tube([pt(42,93),pt(31,159)], .6,'steel')
        tube([pt(31,165),pt(31,171)], .31)
    lathe((-172,1,171),[(0,31),(.5,31)],'steel','Z',caps=False)
    s.part = '3.tone Radiators'
    for x,y,h in [(-210,-50,54),(-144,-52,32),(-131,3,41)]:
        lathe((x,y,76),[(0,7),(h*.65,5),(h*.67,6),(h,4),(h+1,5),(h+3,5)],'gun','Z')
        tube([(x,y,76+h),(x,y,103+h)],.74)
    s.part = '3.lfo'
    s.mast((-183,-12,165),25,2)
    s.panels(-169,-70,80,66,15,15,2)
    # Three pressure vessels, each captured by an independent yoke.
    for j,x in enumerate((-76,18,112)):
        s.group = 'Pressurised hold %02d' % (j+1)
        s.part = ('2.pitch Cargo 01', '2.perform Cargo 02', '2.grain Cargo 03')[j]
        color = ['ochre','sand','ochre'][j]
        s.hull([(x-45,63,61,0),(x-39,79,76,0),(x+39,79,76,0),(x+45,63,61,0)],
               ['gun',color,'gun'],8,1.3)
        b((x,-73,0),(72,2,54),color,.7)
        for i in range(18):
            xx = x+(i-8.5)*4
            b((xx,-74.5,0),(2.2,2,51),color,.5)
        for zz in (24,-24):
            b((x,-77,zz),(73,4,4),'gun')
            b((x,-78,zz+.7),(71,3,2),'sand')
        b((x-14,-77,1),(32,3,24),'slate',.6)
        s.text((x-14,-78.6,2), '0'+str(j+1),22)
        s.text((x-14,-78.6,-8),'KT   //   0286',3)
        for xx in (x-35,x+36):
            b((xx,-77,0),(3,4,58),'sand')
            for i in range(9):
                b((xx,-79.2,i*6-24),(1.5,.7,1.6),'steel',0)
        for sign in (1,-1):
            z = sign*69
            b((x,0,z),(80,53,8),'slate',1)
            for yy in (-29,-23,29):
                tube([(x-47,yy,z+sign*7),(x+47,yy,z+sign*7)],1.9)
        s.part = '2.texture Fuel lines'
        for i in range(3):
            tube([(x-45,-76,-34-3*i),(x-23,-76,-36-3*i),(x-18,-76,-41-3*i),(x+46,-76,-41-3*i)],1.16,'steel')
        # Cryogenic tanks on the keel.
        s.part = '2.tone Cryo tanks'
        lathe((x,-33,-74),[(-40,6),(-36,11),(-28,14),(28,14),(36,11),(40,6)],'hull')
        for xx in (x-26,x+26):
            lathe((xx,-33,-74),[(-2,15),(2,15)],'gun')
        s.part = ('2.pitch', '2.perform', '2.grain')[j]
        b((x,-73,35),(54,3,1.2),'gun')
        s.windows(x-21,-75,35,9,5,3,1)
        s.light((x,-84,34),'deck',420,4)
    # Metres of travel allowed by each cargo lock during a drag.
    for hold in ('2.pitch','2.perform','2.grain'):
        s.parts[hold]['travel'] = 3.5
    for x in (-123,-29,65,159):
        s.group = 'Cargo locks'
        s.part = '2.fx Outer locks' if x in (-123,159) else '2.garden Inner locks'
        s.hull([(x-7,91,86,0),(x+7,91,86,0)],'gun',8,1)
        for sign in (-1,1):
            b((x,-84,sign*32),(19,9,15),'hull',1)
            b((x,-84,sign*20),(10,5,17),'steel',.6)
            s.beam((x,-82,sign*35),(x,-82,sign*63),7,7,'slate')
        b((x,-86,0),(15,8,23),'slate',1)
        for i in (-1,0,1): b((x+i*3.6,-90.2,1),(2,.5,7),'lemon',0,-.49)
        s.panels(x,-87,-16,13,10,3,2)
    s.part = '2.perform'
    s.lamp(1,1,(18,-76,35),'mint')
    s.part = '2.tone'
    s.lamp(1,2,(18,-44,-84),'fire')
    s.part = '2.lfo Antenna array'
    s.mast((65,-32,74),45,1)
    for x in (-18,92):
        b((x,-14,77),(25,22,8),'slate')
        tube([(x,-14,80),(x,-14,101)],2)
        b((x,-14,103),(25,2,8),'hull',.7,.23)
    s.group = 'Bridge and tug'
    # Stepped, undercut bow and a recessed continuous bridge window.
    s.part = '1.fx Tug hull'
    s.hull([(156,77,89,0),(179,89,96,0),(230,89,96,0),(270,80,77,11),(311,51,46,20),(327,26,23,21)],
           ['slate','bone','sand','bone','hull'],8,1.5)
    s.part = '1.perform Registry plate'
    b((217,-83,1),(105,6,62),'coal',1.1)
    s.panels(215,-87,1,95,55,12,6)
    b((218,-92,3),(89,6,48),'bone',2)
    b((218,-95,-13),(89,2,7),'rust')
    for xx in (181,188,195):
        b((xx,-95.5,8),(4,1.2,25),'rust',.25,-.32)
    s.text((229,-95.2,10),'KT-86',19,'gun')
    s.text((229,-95.2,-2),'N I G H T   S H I F T',4.4,'gun')
    s.part = '1.pitch Nose cone'
    s.hull([(248,90,47,1),(282,76,44,3),(320,61,37,6),(347,34,18,16)],
           ['hull','bone','sand'],8,1.3)
    s.part = '1.texture Intake vanes'
    for i in range(4):
        s.beam((258+i*5,-82+i*2,19),(272+i*5,-82+i*2,-15),3,15,'rust')
    s.part = '1.tone Bow skids'
    b((283,-46,-24),(54,44,8),'slate',1.4)
    s.panels(276,-67,-25,48,8,9,1)
    s.part = '1.grain Bridge canopy'
    for z,w in [(42,111),(65,96)]:
        b((241,-53,z),(w,54,9),'bone',2.8)
    s.part = '1.garden Bridge windows'
    b((240,-56,53),(91,39,17),'gun',1.5)
    s.windows(200,-76,53,18,4.8,3.05,3.8)
    for i in range(9):
        b((198+10*i,-77,53),(1,2.5,15),'slate')
    for i in range(9):
        b((284+i*3,-75+i*2,52),(3.1,11,17),'gun')
        b((284+i*3,-81+i*2,52),(1.9,2,4),'deck',.2)
    s.lamp(0,1,(260,-78,54))
    detail_tug(s)
    s.light((244,-88,53),'fire',1400,6)
    s.part = '1.echo Bow conduits'
    for j in range(3):
        tube([(166,-87,-37-j*4),(210,-87,-37-j*4),(219,-84,-45-j*4),(244,-74,-45-j*4)],1.7)
    s.lamp(0,2,(206,-58,-74),'fire')
    s.part = '1.lfo Radio mast'
    s.panels(212,-56,82,51,11,7,1)
    s.mast((210,-39,85),46,0)
    for i in range(3):
        b((187+i*10,-47,95),(5,6,22+i*3),'gun')


def porthole(s, p, r, trim='gold', glass='glass', glow='mint'):
    s.lathe(p, [(-r*.45,r*1.1), (1,r*1.1), (2,r*1.075), (2,r*.95), (3,r*.95), (3,r*.82),
                (2,r*.8), (1,r*.72)], ['gun',trim,trim,'gun',trim,trim,'coal'], 'Y')
    s.lathe(p, [(2,r*.8),(2.5,r*.8)],glow,'Y')
    s.lathe(p, [(2,r*.77), (3,r*.75), (3+r*.18,r*.62),(3+r*.28,r*.42),(3+r*.34,r*.07)],glass,'Y')
    if r > 12:
        x,y,z = p
        for i in range(24):
            a = i*tau/24
            s.box((x+r*cos(a),y-2,z+r*sin(a)), (r*.04,1,r*.04),'steel',0,a)


def crown(s,x,y,z,r,h,glass='glass',trim='chrome'):
    p = (x,y,z)
    s.lathe(p,[(-.15*h, r*1.13),(0,r*1.13),(h*.07,r*1.09),(h*.11,r*1.09),(h*.15,r)],
            [trim,'gun',trim,'coal'],'Z',72)
    s.lathe(p,[(h*(.13+.87*sin(i*pi/40)),r*cos(i*pi/40)) for i in range(20)],glass,'Z',72)
    for i in range(12):
        a = i*tau/12
        s.pipe([(x+r*cos(a)*cos(t*pi/30),y+r*sin(a)*cos(t*pi/30),z+h*(.13+.87*sin(t*pi/30))) for t in range(16)],r*.012,trim)


def saucer(s):
    s.group = 'Spun nickel disc'
    # Group the spun courses by radius and bow / beam / stern sector.
    def disc(x, y, z):
        if x < -90:
            return ('3.perform Stern rim' if -16 < z < 17 else
                    '3.fx Aft shield' if z < 0 else '3.tone Aft deck')
        if x < 60:
            return ('2.echo Gallery' if -16 < z < 17 else '2.pitch Lower shell' if z < 0 else
                    '2.fx Inner steps' if z > 45 else '2.texture Upper deck')
        if z < -32: return '1.tone Heat shield'
        if z < -16: return '1.texture Copper ribs'
        if z < 12: return '1.perform Bow rim'
        if z < 17: return '1.echo Trim ring'
        if z < 41: return '1.fx Forward deck'
        if z < 50: return '1.garden Gold collar'
        if z < 62: return '1.grain Light ring'
        return '1.pitch Dome support'
    s.part = disc
    s.lathe((0,0,0),[(-80,87),(-72,119),(-54,151),(-49,176),(-32,208),(-21,253),
                     (-15,275),(-8,287),(-5,289),(3,289),(6,288),(10,278),(13,264),
                     (17,254),(41,206),(42,188),(45,188),(48,188),(53,164),(61,149),(62,132),(78,116),(85,89)],
            ['gun','copper','gold','slate','steel','gun','gold','chrome','gun','chrome','gold','steel',
             'gun','gold','steel','gold','chrome','steel','gold','coal','hull','gold'],'Z',144)
    s.group = 'Observation gallery'
    for i in range(160):
        a = i*tau/160
        def pt(r,z): return (r*sin(a),-r*cos(a),z)
        s.part = disc(*pt(289,0))
        s.lathe(pt(289,0),[(-1.8,1.9),(1.8,1.9)],'deck' if i%5 else 'fire','Z',8)
        s.part = '1.texture' if pt(227,29)[0] >= 60 else disc(*pt(227,29))
        s.pipe([pt(255,16),pt(205,41)],1.2,'copper' if i%4 else 'steel')
        if not i%4:
            s.part = disc(*pt(207,-36))
            s.pipe([pt(253,-20),pt(209,-34),pt(179,-52),pt(136,-66)],2.4,'gold')
    s.part = '2.perform Jade dome'
    crown(s,0,0,79,90,56,'jade','gold')
    s.part = '2.tone Atomic core'
    s.lathe((0,0,-81),[(-34,34),(-31,46),(-27,48),(-19,58),(-18,63),(-8,68),(12,75)],
            ['gold','gun','mint','gold','jade','gold'],'Z')
    for i in range(2):
        s.part = '3.grain Upper nacelle' if i == 0 else '3.pitch Lower nacelle'
        s.lathe((-271,-24,25-i*50),[(-28,22),(-21,24),(-18,24),(1,25),(38,25),(73,19)],['gun','gold','copper','steel','gold'])
        for dx in (-21,-15,-9,-3):
            s.lathe((-271,-24,25-i*50),[(dx,25),(dx+1,25)],'gold',caps=False)
        s.part = '3.echo Upper drive' if i == 0 else '3.texture Lower drive'
        s.nozzle((-345,-24,25-i*50),24,'gold','mint')
    for j,a in enumerate((.58,-.45,-1.42)):
        x,y = 177*sin(a),-177*cos(a)
        s.part = ('1.lfo Bow aerial', '2.lfo Transmitter', '3.lfo Aft aerial')[j]
        s.mast((x,y,41),[42,101,60][j],j)
        s.part = disc(x,y,0)
        s.lamp(j,1,(289*sin(a),-289*cos(a),0),'deck')
        s.part = disc(x,y,-33)
        s.lamp(j,2,(210*sin(a),-210*cos(a),-33),'mint')
    s.both_sides = True
    s.group = 'Atomic lens'
    s.part = '2.garden Atomic lens'
    porthole(s,(-89,-287,1),34,'gold','jade')
    for x in [-148,-25]:
        s.part = '3.garden Aft lens' if x < -100 else '2.grain Inner lens'
        porthole(s,(x,-(297**2-x*x)**.5,0),16,'chrome','jade')


def hauler(s):
    s.both_sides = True
    s.group = 'HX-77 • ore train'
    s.part = '2.fx Ore frame'
    s.box((6,0,0),(372,55,62),'coal',3)
    for i,x in enumerate((-138,-55,28,111)):
        s.part = ('2.pitch Ore car 01', '2.perform Ore car 02', '2.grain Ore car 03', '2.tone Ore car 04')[i]
        color = ('rust','ochre','red','rust')[i]
        s.box((x,0,0),(76,103,87),'gun',4)
        for k in range(13):
            s.box((x-33+k*5.5,-54,0),(4,6,71),color,.4)
        s.part = '2.fx'
        for z in (-48,48):
            s.box((x,0,z),(76,112,6),'hull')
            s.beam((x-41,-70,z),(x+41,-70,-z),5,6,'bone',.7)
            s.beam((x-41,-70,z),(x+41,-70,z),5,6,'slate')
            s.box((x-40,-70,z),(13,10,15),'sand')
        s.box((x-40,-69,0),(6,10,97),'bone')
        s.part = '2.garden Transfer rails'
        for j in (0,1):
            s.pipe([(x-42,-64,52+j*5),(x+42,-64,52+j*5)],2,'steel')
        s.light((x,-84,35),'fire',850,3)
        s.windows(x-32,-62,39,10,6,2,1)
        s.part = '2.texture Hopper gates'
        s.panels(x,-55,-59,72,15,10,2)
    s.both_sides = False
    s.group = 'Fission plant'
    for z in (-54,0,54):
        s.part = {-54:'3.pitch Lower drive', 0:'3.perform Main drive', 54:'3.grain Upper drive'}[z]
        s.nozzle((-349,-26,z),26,'copper')
    s.both_sides = True
    s.part = '3.fx Fission plant'
    s.hull([(-297,52,81,0),(-278,78,97,0),(-246,78,97,0),(-237,78,97,0),(-201,78,97,0),
            (-185,64,86,0),(-164,56,67,0)],['gun','bone','red','bone','slate','steel'],8,1.1)
    s.part = '2.garden'
    for x in (-125,-42,41,124):
        for j in range(4):
            s.box((x-26+j*13,-31,53),(11,23,7),'slate')
            s.box((x-26+j*13,-33,57),(8,17,2),'hull')
        s.pipe([(x-47,-63,-10),(x+37,-63,-10)],1,'copper')
        s.panels(x-12,-58,27,63,11,10,1)
    s.part = '3.texture Steam pipes'
    for z in (-56,0,54):
        for i in range(4):
            s.pipe([(-317,-40,z+i*2),(-287,-70,z+i*2),(-270,-74,z+i*2)],.9)
    s.part = '3.garden Pump room'
    s.panels(-242,-74,0,84,32,12,3)
    for z in (-50,48):
        s.part = '3.echo Upper cabin' if z > 0 else '3.tone Lower cabin'
        s.box((-238,-64,z),(69,24,27),'bone',1)
        s.box((-241,-77,z),(11,3,27),'rust')
        s.windows(-266,-77,z-9,14)
    s.text((-260,-77,50),'77',16,'gun')
    s.part = '3.lfo Reactor mast'
    s.mast((-256,-30,78),45,2)
    s.part = '3.echo'
    s.lamp(2,1,(-216,-79,39))
    s.part = '3.tone'
    s.lamp(2,2,(-251,-39,-82),'fire')
    for j,x in enumerate((-89,78)):
        s.group = 'Crane %d' % j
        s.part = '2.echo Aft crane' if j==0 else '2.lfo Forward crane'
        s.beam((x-32,0,43),(x,0,104),6,8,'signal')
        s.beam((x,0,104),(x+23,0,40),7,9,'signal')
        s.beam((x-45,0,91),(x+57,0,130),5,8,'ochre')
        s.pipe([(x-42,0,91),(x,0,135),(x+56,0,130),(x+56,0,69)],.75)
        s.box((x+54,0,68),(9,9,6),'signal')
        for i in range(8):
            s.beam((x-34+10*i,0,98+3.8*i),(x-29+10*i,0,110+3.8*i),1.8,5,'sand')
            s.beam((x-29+10*i,0,110+3.8*i),(x-24+10*i,0,102+3.8*i),1.6,5,'gun')
        s.beam((x-36,0,107),(x+51,0,140),2.7,6,'signal')
        s.box((x,0,60),(42,32,19),'slate',1)
        s.windows(x-12,-17,63,5,5,3,3)
    s.lamp(1,0,(78,0,135),'port')
    s.part = '2.garden'
    s.lamp(1,1,(-12,-74,47),'mint')
    s.part = '2.texture'
    s.lamp(1,2,(14,-62,-62))
    s.group = 'Habitation'
    s.part = lambda x,y,z: '1.pitch Nose' if x>240 else '1.fx Habitation hull'
    s.hull([(149,50,56,0),(177,71,82,0),(233,71,82,0),(304,39,46,6),(331,21,18,11)],
           ['slate','bone','bone','sand'],8,1.8)
    s.part = '1.perform Bridge'
    s.box((222,-62,18),(95,19,19),'gun',1.5)
    s.windows(182,-72,18,17,5,3.7,5)
    s.part = '1.grain Service bay'
    s.panels(215,-67,-15,77,28,9,3)
    s.part = '1.texture Fins'
    for i in range(7):
        s.box((179+i*7,-48,61),(4,14,15),'slate',.5)
    s.part = '1.tone Keel vents'
    s.panels(213,-51,-56,60,15,10,2)
    s.part = '1.garden Hatch'
    s.box((269,-58,1),(26,14,17),'sand')
    s.text((269,-65.4,1),'HX',15,'rust')
    s.part = '1.lfo Mast'
    s.mast((201,0,72),47,0)
    s.part = '1.perform'
    s.lamp(0,1,(255,-72,18))
    s.part = '1.tone'
    s.lamp(0,2,(232,-53,-52),'fire')
    s.part = '1.echo Dish'
    s.lathe((236,0,72),[(0,9),(29,4),(34,7),(41,23),(47,28),(48,28),(43,17),(40,5)],'ice','Z')
    s.pipe([(236,0,105),(236,0,137)],.9)


def detail_tug(s):
    # Distinct scales, from bolted access plates down to rails and cable bundles.
    b,tube = s.box,s.pipe
    s.group = 'Ventilation and maintenance decks'
    def rail(x,y,z,length):
        b((x,y,z),(length,7,1.45),'slate')
        for i in range(int(length/6)+1):
            xx = x-length*.5+i*6
            tube([(xx,y-3,z),(xx,y-3,z+4.5)],.32,'steel')
        for dz in (2.5,4.5): tube([(x-length*.5,y-3,z+dz),(x+length*.5,y-3,z+dz)],.27,'ochre')
    s.part = '3.echo'
    rail(-172,-102,47,82)
    rail(-183,-108,-47,59)
    s.part = '1.perform'
    rail(218,-97,-24,93)
    s.part = '3.tone'
    for i in range(2):
        z = (-1)**i
        # Inclined radiator louvers.
        for j in range(15):
            x = -211+j*4.8
            s.beam((x,-94,z*46),(x,-94,z*82),1.8,5,'gun' if j%3 else 'hull')
            tube([(x,-94,z*49),(x,-66,z*76),(x,-48,z*92)],.65,'steel')
        b((-175,-93,64*z),(70,4,31),'gun')
        s.panels(-177,-96,61*z,64,22,13,3)
    for j,x in enumerate((-76,18,112)):
        s.part = ('2.pitch', '2.perform', '2.grain')[j]
        rail(x,-77,23,66)
        for i in range(5):
            # Armor tiles on the chamfer.
            for k in range(2):
                y = -61+k*21
                z = 40.8+k*20.25
                p = x-27+i*13.6
                s.pipe([(p-6,y-9,z-8.7),(p+6,y-9,z-8.7),(p+6,y+9,z+8.7),(p-6,y+9,z+8.7),(p-6,y-9,z-8.7)],.38,'slate')
        s.part = '2.echo Cargo gantry'
        s.panels(x,-37,76,62,10,12,2)
        s.part = '2.texture'
        for i in range(3):
            tube([(x-40,-67,-40-i*3),(x-32,-69,-54-i*3),(x+25,-67,-54-i*3),(x+39,-67,-42-i*3)],1,'gun')
        s.part = ('2.pitch', '2.perform', '2.grain')[j]
        for xx in (x-37,x+37):
            tube([(xx,-75,27),(xx,-72,36),(xx,-27,81)],2.15,'hull')
            for z in (-46,48):
                b((xx,-71,z),(6,13,14),'gun')
    s.part = '1.grain'
    rail(234,-81,41,112)
    for a in (177,183,189,195):
        tube([(a,-74,44),(a,-74,65),(a,-54,84),(a,-28,88)],1.7,'slate')
    s.part = '1.perform'
    for i in range(21):
        x = 178+i*4
        b((x,-95.5,23),(1.2,1,1.2),'steel',0)
    for x in (-220,-145,170,263):
        s.part = '3.garden' if x < 0 else '1.perform'
        for dz in (-24,-6,12):
            b((x,-99,dz),(6,6,9),'slate')
            b((x,-102,dz+2),(4,1,1.2),'lemon',0)
    for z in (-41,35):
        s.part = '3.grain' if z > 0 else '3.pitch'
        for i in range(4):
            x = -279+i*6
            s.lathe((x,-45,z),[(-1,32),(1,32)],'gun',caps=False)
    s.part = '3.texture'
    for i in range(7):
        tube([(-250,-75,48+i*2),(-228,-77,58+i*2),(-222,-72,69+i*2),(-189,-65,75+i*2)],.82,'copper' if i==4 else 'steel')
    for x in (-167,-95,-47,78,135,224):
        s.light((x,-96,56),'deck',620,2)
    # Dorsal catwalk. Cable trays and sodium pools break up the enormous freight doors.
    s.group = 'Dock service gantry'
    for j,x in enumerate((-76,18,112)):
        s.part = '2.echo'
        rail(x,-39,85,93)
        for k in range(3):
            z = 81+k*2
            tube([(x-48,-32,z),(x+47,-32,z)],.73,'gun' if k==1 else 'copper')
        s.part = ('2.pitch', '2.perform', '2.grain')[j]
        for a in (-1,1):
            xx = x+a*29
            b((xx,-78,26),(7,5,3),'slate')
            b((xx,-80,24),(4,2,1),'fire',0)
            s.light((xx,-84,20),'fire' if j!=1 else 'white',1120,2)
        # Braces carry the upper walkway and tie into the pressure vessel.
        s.part = '2.echo'
        for dx in (-37,-20,20,37):
            tube([(x+dx,-26,73),(x+dx,-39,84),(x+dx,-46,81),(x+dx,-49,61)],.93,'gun')
        for i in range(3):
            tube([(x-41,-31,88+i*1.3),(x-8,-31,93+i*1.3),(x+38,-31,91+i*1.3)],.49,'steel')
        s.part = '2.tone'
        s.panels(x,-65,-60,37,8,9,1)
        tube([(x-38,-51,-62),(x-31,-51,-77),(x+32,-51,-77),(x+38,-51,-62)],.89)
        s.part = ('2.pitch', '2.perform', '2.grain')[j]
        for k in range(10):
            xx=x-23+k*5
            b((xx,-81,-24),(1,.6,1),'deck' if k%5==1 else 'gun',0)
    s.part = '3.tone'
    for k in range(14):
        b((-220+4*k,-59,89),(2,11,9),'slate')
    rail(-169,-59,95,82)
    for j in range(12):
        b((-208,-81,60+j*5),(5,.8,.61),'steel',0)
    for x in (-211,-205):
        tube([(x,-81,56),(x,-81,116)],.56)
    # The electrical station and the directional antenna above the bridge.
    s.part = '1.lfo'
    s.panels(225,-46,91,51,10,11,2)
    rail(225,-51,96,57)
    s.part = '1.grain'
    for i in range(4):
        tube([(256+i*3,-62,62),(256+i*3,-54,71),(256+i*3,-39,75)],.9)
    for x,z in [(-217,48),(-145,-49),(175,72),(248,-27),(271,44)]:
        s.part = '3.tone' if x < 0 else '1.fx'
        b((x,-103,z),(4,2,2),'deck',.2)
        s.light((x,-108,z-2),'deck',680,1.5)
    s.part = '3.lfo'
    for i in range(3):
        tube([(-187+i*4,-50,89),(-184+i*4,-44,109),(-171+i*4,-37,113)],1.32,'slate')
    tube([(-209,-50,151),(-173,-6,173),(-144,-52,128)],.22)
    tube([(-141,-71,74),(-125,-59,112),(-91,-33,85)],.54,'gun')
    tube([(-125,-59,112),(-125,-45,86)],.63)
    s.light((-141,-85,79),'argon',2250,2)
    s.light((-171,-54,133),'fire',1700,2)
    s.part = '2.echo'
    for i in range(8):
        x = -132+i*43
        b((x,-37,83),(14,9,5),'gun')
        b((x,-41,84),(3,1,1),'deck',0)


def fin(s, y, profile, materials):
    # root to tip, z, sweep position and chord, thickness
    rings = []
    for z,x,w,r in profile:
        rings.append([(x+w*.5*cos(t*tau/16),y+r*sin(t*tau/16),z) for t in range(16)])
    if profile[0][0] > profile[-1][0]:
        rings.reverse()
        if isinstance(materials,list):
            materials = materials[::-1]
    s.loft(rings,materials,smooth=True)


def blister(s,x,y,z,w,r,h,m,tilt=0):
    s.hull([(x+w*sin(t),r*cos(t),h*cos(t),z+tilt*sin(t)) for t in
            (i*1.56/20 for i in range(-20,21))],m,48,smooth=True,y=y)


def coachline(s,stations,parts):
    # Strips follow the curvature of the hull, with a varying vertical offset.
    for m, offset, width in parts:
        s.part = {
            'pink': '1.texture Rose stripe' if offset > 0 else '2.tone Lower stripe',
            'signal': '1.grain Orange stripe', 'lemon': '1.echo Yellow stripe',
            'pool': '2.echo Cyan stripe', 'gold': '2.pitch Keel stripe',
        }[m]
        for sign in (1,-1):
            rows = []
            for x,ry,rz,z,lift in stations:
                row = []
                for i in range(6):
                    a = lift+offset+width*i/5
                    row.append((x,sign*(ry+1.1)*cos(a),z+(rz+1.1)*sin(a)))
                rows.append(row)
            faces = []
            for j in range(len(rows)-1):
                for k in range(5):
                    a = j*6+k
                    f = (a,a+1,a+7,a+6)
                    faces.append(f if sign == 1 else f[::-1])
            s.mesh([p for row in rows for p in row],faces,m,smooth=True)


def dreamboat(s):
    s.group = 'Coachbuilt op-art shell'
    stations = [(-255,57,56,0,-.04),(-222,80,68,0,.21),(-176,93,73,1,.26),(-130,95,72,2,.16),
                (-82,99,78,3,.36),(-38,103,92,3,.59),(0,108,99,4,.7),(40,103,94,4,.61),
                (90,93,78,4,.39),(135,85,61,3,.03),(183,74,50,3,-.25),(247,52,29,5,-.36),
                (300,22,11,11,-.34),(331,3,2,19,-.2)]
    def enamel(x,y,z):
        if x > 200: return '1.pitch Nose'
        if x > 90: return '1.fx Forward shell'
        if x < -115: return '3.garden Aft gallery' if z > 40 else '3.fx Aft shell'
        return '2.fx Enamel crown'
    s.part = enamel
    s.hull([p[:4] for p in stations], 'bone',64,smooth=True,phase=0)
    coachline(s,stations,[('pink',.045,.24), ('signal',.295,.12), ('lemon',.433,.125), ('pool',-.065,.085)])
    coachline(s,[(*p[:4],-.46-p[4]*.43) for p in stations],[('pink',-.14,.22), ('gold',.08,.075)])
    for sign in (-1,1):
        s.part = '3.lfo Dorsal fin' if sign > 0 else '3.tone Ventral fin'
        fin(s,0,[(35*sign,-155,141,19),(82*sign,-204,103,12),(92*sign,-223,87,11),
                 (103*sign,-240,67,10),(124*sign,-293,19,3),(128*sign,-296,10,2)],
            ['pink','lemon','pool','pink','gold'])
        s.part = '3.pitch Upper drive' if sign > 0 else '3.grain Lower drive'
        s.nozzle((-309,-24,sign*32),31,'gold','mint')
    s.both_sides = True
    s.group = 'Prismatic iris'
    s.part = '2.texture Iris surround'
    blister(s,0,-88,0,131,32,57,'gold')
    s.part = '2.grain Iris mount'
    blister(s,0,-96,1,122,31,51,'pool')
    s.part = '2.perform Prismatic iris'
    porthole(s,(-6,-128,1),59,'chrome','jade')
    for x,z in [(-155,32),(-156,-27),(146,10)]:
        s.part = '1.perform Forward rosette' if x > 0 else '3.echo Upper rosette' if z>0 else '3.texture Lower rosette'
        for i in range(8):
            a = tau*i/8
            s.lathe((x+11*cos(a),-94,z+11*sin(a)),[(-6,4),(1,5),(2,4)],'lemon','Y',16)
        s.lathe((x,-94,z),[(-7,7),(2,7)],'red','Y')
    for x in (-150,132):
        s.part = '3.perform Aft portholes' if x<0 else '1.garden Forward portholes'
        y = -94 if x<0 else -86
        for i in range(4):
            porthole(s,(x+(i-1.5)*16,y,1 if x<0 else 31),5,'gold','glass','deck')
    s.part = '1.garden'
    s.box((145,-79,31),(72,19,11),'gold',2)
    s.group = 'Solarium'
    s.part = '2.garden Solarium'
    crown(s,49,0,71,65,46,'violet','gold')
    s.part = '1.lfo Bow antenna'
    s.mast((149,-8,53),43,0)
    s.part = '2.lfo Dorsal antenna'
    s.mast((-45,-57,72),48,1)
    s.part = '3.lfo'
    s.lamp(2,0,(-294,0,127),'port')
    for i,(x,y,z) in enumerate([(145,-94,32),(-6,-151,1),(-191,-88,3)]):
        s.part = ('1.garden','2.perform','3.perform')[i]
        s.lamp(i,1,(x,y,z),'mint')
        s.lamp(i,2,[(172,-14,-47),(-6,-36,-87),(-242,0,-120)][i],'deck')


def hyper(s):
    s.group = 'Machined delta'
    points = [(-257,66,56,4),(-232,79,67,4),(-162,94,75,3),(-105,88,59,1),
              (5,81,44,-4),(124,65,43,-6),(207,49,34,-8),(304,28,16,-12),(365,3,2,-15)]
    def delta(x,y,z):
        if x > 220: return '1.pitch Nose'
        if x > 64: return '1.tone Forward keel'
        if z < 0: return '2.tone Lower delta'
        return '2.lfo Upper delta' if x > -130 else '3.fx Thrust casing'
    s.part = delta
    s.hull(points,['gun','chrome','chrome','steel','chrome','steel','chrome','gun'],48,smooth=True)
    for sign in (-1,1):
        s.part = '3.grain Upper drive' if sign>0 else '3.pitch Lower drive'
        s.nozzle((-317,-38,sign*31),30,'chrome','indigo')
        s.part = '3.lfo Upper fins'
        fin(s,sign*37,[(40,-155,174,12),(93,-193,114,8),(101,-207,104,7),
                          (147,-290,37,4),(151,-299,28,3)],['steel','violet','chrome','mint'])
        s.part = '3.tone Lower fins'
        fin(s,sign*39,[(-39,-127,116,10),(-67,-151,83,7),(-95,-228,14,2)],['gun','steel'])
    s.group = 'Split induction pods'
    for sign in (-1,1):
        y = 76*sign
        s.part = lambda x,y,z: '2.fx Intake lip' if x > -71 else '2.texture Induction jacket'
        blister(s,-110,y,-2,169,47,53,'gun',-6)
        s.part = lambda x,y,z: '2.garden Intake lights' if z > 26 else '2.grain Chrome intake'
        blister(s,-107,y*1.23,-2,159,36,49,'chrome',-6)
        s.part = '2.perform Violet intake'
        blister(s,-114,y*1.37,-3,131,35,35,'violet',-5)
        s.part = '3.perform Intake throat'
        blister(s,-154,y*1.58,-5,86,25,15,'coal')
        s.part = '3.texture Vanes'
        for j in range(25):
            u = j/24
            x = -226+148*u
            f = sin(.2+u*2.7)
            s.box((x,y*1.87,-5),(2.7,21,23*f),'mint' if j%7==0 else 'steel',.6,-.46)
        s.part = '3.echo Induction drive'
        s.nozzle((-281,y,-1),22,'steel','indigo',sign<0)
    s.part = '3.lfo'
    for j in range(3):
        s.pipe([(-254,-46,108+j*6),(-179,-46,68+j*6),(-139,-46,55+j*6)],1,'chrome')
    s.both_sides = True
    s.group = 'Conning blister'
    s.part = '2.pitch Canopy sill'
    blister(s,114,0,26,117,48,46,'chrome',-16)
    s.part = '1.grain Canopy'
    blister(s,123,-3,35,92,45,36,'violet',-16)
    s.part = '1.fx Conning blister'
    blister(s,185,-47,-4,137,21,29,'gun',-6)
    s.part = lambda x,y,z: '1.echo Bridge fairing' if x>225 else '1.perform Bridge'
    blister(s,180,-53,-4,122,20,25,'steel',-6)
    s.part = '1.garden Bridge glass'
    blister(s,164,-68,-1,71,8,10,'glass',-8)
    s.part = '1.lfo Bow beacon'
    for j in range(12): s.box((120+j*8,-76,1-j*.66),(5,3,1),'argon',0)
    for i, p in enumerate([(142,-8,67),(-39,-26,54),(-294,-37,150)]):
        s.part = ('1.lfo Bow beacon','2.lfo','3.lfo')[i]
        s.lamp(i,0,p,'white')
        s.lamp(i,1,[(202,-73,-7),(-46,-134,0),(-214,-134,0)][i],'mint')
        s.part = ('1.tone','2.tone','3.tone')[i]
        s.lamp(i,2,[(160,-30,-41),(-25,-93,-44),(-219,-41,-91)][i],'indigo')


def aqua(s):
    s.group = 'Porcelain pressure jacket'
    for z in (-54,0,54):
        s.part = {-54:'3.pitch Lower drive',0:'3.perform Main drive',54:'3.grain Upper drive'}[z]
        s.nozzle((-320,-17,z),26,'copper','mint')
    profile = [(-267,62),(-255,80),(-236,88),(-223,88),(-213,82),(-154,79),
               (-69,82),(0,102),(74,84),(145,78),(207,75),(224,73),(228,72),
               (249,64),(261,56),(271,46),(286,25),(291,6)]
    def jacket(x,y,z):
        if x < -220: return '3.fx Copper collar'
        if x < -70: return '2.tone Aft lamps' if z < -29 else '3.texture Aft shell'
        if x < 75: return '2.fx Pressure jacket'
        if x < 205: return '1.tone Forward lamps' if z < -29 else '1.fx Forward jacket'
        return '1.texture Bow collar' if x<260 else '1.pitch Nose cap'
    s.part = jacket
    s.lathe((0,0,0),profile,['steel','signal','chrome','ice','pool','ice','pool','pool','ice','pool',
                           'ice','chrome','ice','ice','signal','signal','ice'],n=80)
    for sign in (-1,1):
        s.part = '3.lfo Upper fin' if sign > 0 else '3.tone Lower fin'
        fin(s,0,[(sign*53,-182,119,22),(sign*95,-193,96,16),(sign*108,-204,89,14),
                 (sign*132,-236,59,11),(sign*143,-250,32,5),(sign*144,-250,19,3)],
            ['ice','pool','ice','signal','signal'])
    for x,r in [(-145,46),(0,74),(144,45)]:
        s.part = {-145:'3.echo Aft dome',0:'2.garden Main dome',144:'1.garden Bow dome'}[x]
        crown(s,x,0,66,r,r*1.16,'glass' if x else 'jade','ice')
    s.both_sides = True
    s.group = 'Aquarium promenade'
    for x in (-142,142):
        s.part = '3.garden Aft blister' if x<0 else '1.perform Forward blister'
        blister(s,x,-65,1,82,29,42,'pool')
        s.part = '2.texture Aft glass' if x<0 else '1.grain Forward glass'
        blister(s,x,-71,3,72,29,29,'glass')
        s.part = '2.echo Aft portholes' if x<0 else '1.echo Forward portholes'
        for i in range(5):
            porthole(s,(x-45+22*i,-100,3),8,'chrome','jade','deck')
        s.part = '2.tone Aft lamps' if x<0 else '1.tone Forward lamps'
        s.windows(x-45,-94,-17,19,5,3,1)
    s.part = '2.grain Outer lens'
    porthole(s,(0,-104,0),77,'ice','glass','mint')
    s.part = '2.perform Jade lens'
    porthole(s,(0,-133,0),48,'gold','jade','deck')
    s.part = '2.lfo Lens lights'
    for i in range(8):
        a = i*tau/8
        s.lathe((47*cos(a),-141,47*sin(a)),[(0,1),(2,1)],'fire','Y',12)
    for i,x in enumerate((142,0,-142)):
        s.part = ('1.garden','2.garden','3.echo')[i]
        s.lamp(i,0,(x,0,152 if i==1 else 120),'mint')
        s.part = ('1.echo','2.perform','2.echo')[i]
        s.lamp(i,1,(x,-152 if i==1 else -106,3),'deck')
        s.lamp(i,2,(x,-27,-95 if i==1 else -74),'argon')


def liner(s):
    s.group = 'Long Shadow • keel'
    def plating(x,y,z):
        if x > 245: return '1.pitch Prow'
        if x > 140: return '1.lfo Bow mast' if z > 34 else '1.fx Forecastle'
        return '2.tone Keel' if x > -178 else '3.fx Engine room'
    s.part = plating
    s.hull([(-257,59,57,2),(-224,71,68,1),(-178,77,72,0),(127,77,72,0),
            (156,71,67,1),(244,52,44,9),(332,9,10,26),(359,2,2,32)],'ice',8,1.7)
    for z in (-27,27):
        s.part = '3.grain Upper drive' if z > 0 else '3.pitch Lower drive'
        s.nozzle((-313,-21,z),26,'gold','argon')
    s.both_sides = True
    y = -70
    s.part = '2.fx Promenade'
    s.box((-28,y,0),(342,9,56),'pool',1)
    s.part = '2.texture Swept fairing'
    s.beam((-138,y,-16),(53,y,16),32,13,'ice',1)
    s.part = '3.texture Red fairing'
    s.beam((-193,y,11),(-98,y,-11),26,17,'red',1)
    for i in range(8):
        s.part = '2.garden Aft portholes' if i < 4 else '1.garden Forward portholes'
        porthole(s,(-90+i*31,-80,1),12,'gold','glass','deck')
    s.part = '2.echo Waterline lamps'
    s.box((-25,y,29),(288,7,6),'gun')
    s.windows(-159,-75,29,54,5,3.3,2.1)
    s.group = 'Promenade decks'
    for i in range(3):
        s.part = ('2.perform Main deck','2.grain Upper deck','2.pitch Sun deck')[i]
        z = 66+i*19
        w = 198-i*41
        center = 22-i*5
        s.box((center,0,z),(w,85-10*i,8),'ice',2.8)
        s.box((center,0,z+9),(w-24,79-10*i,12),'glass',1.7)
        s.windows(center-w*.5+18,-40+5*i,z+11,int((w-30)/6),6,4.6,3.1)
    s.part = '2.lfo Mast deck'
    s.box((15,0,121),(106,68,9),'ice',3)
    s.mast((7,-4,123),36,1)
    for x in (-127,143):
        s.part = '3.echo Aft lounge' if x < 0 else '1.grain Forward lounge'
        s.box((x,-55,59),(68,14,7),'slate')
        s.windows(x-30,-63,59,14,4,3,2)
    for x in (-211,174):
        s.part = '3.perform Pump room' if x<0 else '1.texture Service hatch'
        s.panels(x,-64,-22,40,16,10,2)
    s.group = 'Ventilation stacks'
    for j in range(3):
        x = -166+27*j
        s.part = '3.garden Aft mast' if j == 0 else '3.lfo Funnels'
        for a,w,m in ((0,41,'rust'),(24,7,'ice'),(32,7,'gun')):
            s.beam((x-a*.55,0,53+a),(x-(a+w)*.55,0,53+a+w),19,42,m,1.4)
    s.part = '3.perform'
    s.panels(-212,-68,-4,51,50,12,7)
    s.part = '3.garden Aft mast'
    s.mast((-186,0,91),21,2)
    s.part = '3.perform'
    s.lamp(2,1,(-198,-72,6))
    s.part = '3.tone'
    s.lamp(2,2,(-199,-37,-58))
    s.part = '2.garden'
    s.lamp(1,1,(2,-86,0))
    s.part = '2.tone'
    s.lamp(1,2,(-18,-39,-63))
    s.part = '1.lfo Bow mast'
    s.mast((189,0,60),25,0)
    for z,m in [(-22,'pool'),(-16,'red'),(33,'gun')]:
        s.part = {-22:'1.tone Keel rail', -16:'1.echo Red rail', 33:'1.perform Bridge rail'}[z]
        s.pipe([(122,-71,z),(157,-67,z+1),(226,-54,z*.68+8),(254,-49,z*.58+10),(316,-17,22+z*.22)],2.3,m)
    s.part = '1.perform'
    for i in range(17):
        s.box((158+i*6,-68+i*1.55,24),(4,2,2.1),'deck',0)
    s.lamp(0,1,(231,-50,24))
    s.part = '1.tone'
    s.lamp(0,2,(184,-45,-40),'mint')


def nomad(s):
    s.group = 'Glass Nomad • carbon skeleton'
    s.part = '2.tone Carbon keel'
    blister(s,6,0,-7,302,72,53,'gun',-4)
    for z in (-43,0,43):
        s.part = {-43:'3.pitch Lower drive',0:'3.perform Main drive',43:'3.grain Upper drive'}[z]
        s.nozzle((-324,-17,z),21,'chrome','argon')
    def frame(x,y,z):
        if x > 260: return '1.pitch Nose'
        if x > 100: return '1.fx Forward frame'
        return '2.fx Central frame' if x > -145 else '3.fx Aft frame'
    s.part = frame
    s.hull([(-280,41,56,0),(-231,73,64,0),(-184,81,55,0),(-92,76,47,4),(26,81,51,5),
            (225,52,39,1),(306,27,26,-7),(380,3,2,-14)],['gun','chrome','ice','slate','ice','chrome','ice'],10,1.5)
    s.group = 'Polarising glass'
    s.part = lambda x,y,z: ('1.grain Windscreen' if x>75 else '2.perform Skylight' if x>-41 else '2.grain Rear canopy')
    s.hull([(-155,19,11,45),(-90,68,48,51),(-41,72,64,51),(14,70,67,51),
            (75,63,53,43),(200,29,17,33),(226,2,2,27)],['ice','glass','violet','glass','glass','chrome'],12,1)
    s.part = '2.lfo Canopy ribs'
    for x,z,y,h in [(-90,51,68,48),(-41,51,72,64),(14,51,70,67),(75,43,63,53)]:
        s.pipe([(x,-y*cos(a),z+h*sin(a)) for a in ((i+.5)*tau/12 for i in range(6))],1.5)
    s.group = 'Split nacelles'
    for sign in (-1,1):
        y = 69*sign
        s.part = '2.texture Nacelle shell'
        blister(s,-94,y,-6,185,38,62,'ice',13)
        s.part = '2.pitch Nacelle trim'
        blister(s,-94,y*1.33,-4,166,25,46,'chrome',13)
        s.part = '2.garden Nacelle glass'
        blister(s,-94,y*1.49,0,155,19,31,'glass',13)
        s.part = '3.echo Induction strip'
        blister(s,-116,y*1.72,-2,102,6,6,'argon',8)
        s.part = '3.texture Louver bank'
        for j in range(42):
            x = -204+j*4.2
            s.box((x,y*1.78,-9+j*.31),(1.2,8,11),'gun',.18,-.6)
        s.part = '2.echo Ventral fins'
        fin(s,y,[(-24,-68,129,15),(-58,-24,76,8),(-114,90,19,4),(-116,99,9,2)],['ice','chrome','argon'])
        s.part = '3.lfo Dorsal fins'
        fin(s,y*.58,[(17,-217,79,11),(73,-225,49,5),(100,-207,11,2)],['steel','ice'])
        s.part = lambda x,y,z: '1.lfo Nose fairing' if x>260 else '1.texture Forward nacelle'
        blister(s,199,sign*55,-3,157,26,24,'steel',-10)
        s.part = '1.perform Forward shell'
        blister(s,202,sign*59,-6,148,22,19,'ice',-9)
        s.part = '1.garden Forward lens'
        blister(s,216,sign*69,-4,101,16,8,'violet',-9)
    s.both_sides = True
    s.part = '1.echo Pilot lamps'
    for i in range(30):
        s.box((153+i*4,-85,2-i*.32),(2.6,1.5,1),'mint',0)
    for i,(x,z) in enumerate([(180,52),(-24,117),(-209,99)]):
        s.part = ('1.grain','2.perform','3.lfo')[i]
        s.lamp(i,0,(x,-14 if i<2 else -40,z),'white')
        s.part = ('1.echo','2.garden','3.echo')[i]
        s.lamp(i,1,[(242,-85,-6),(-32,-121,6),(-204,-121,-11)][i],'mint')
        s.part = ('1.fx','2.echo','3.tone')[i]
        s.lamp(i,2,[(204,-39,-34),(90,-69,-113),(-185,-70,-65)][i],'argon')


def orbiter(s):
    s.group = 'Thermal protection'
    # Extra seams under two hoops let the entire registration plate take a
    # drag, including the bare steel between the letters. Radius stays 80.
    profile = [(-226,71),(-216,79),(-209,80),(-14,80),(71,80),(130,80),(160,79),(190,77),
               (222,72),(251,65),(278,56),(304,44),(328,28),(342,16),(350,6),(351,1)]
    def plating(x,y,z):
        if x > 300: return '1.pitch Nose cap'
        if x > 223: return '1.grain Nose shield'
        if x > 130: return '1.fx Crew section'
        if -14 < x < 71 and abs(z) < 12: return '2.perform Registry'
        return '2.fx Payload hull' if x > -209 else '3.fx Aft skirt'
    s.part = plating
    s.lathe((0,0,0),profile,['gun'] + ['steel']*12 + ['gun','coal'],n=112)
    for j in range(22):
        x = -218+j*17
        s.part = '2.garden Work lights' if abs(x)<46 else '2.grain Aft hoops' if x<0 else '2.echo Fore hoops'
        s.lathe((x,0,0),[(-.4,80.35),(.4,80.35)],'gun' if j%5==0 else 'hull',n=96,caps=False)
    s.both_sides = True
    for j in range(74):
        x = -210+j*6.65
        rad = next(r+(t-r)*(x-a)/(b-a) for (a,r),(b,t) in zip(profile,profile[1:]) if a<=x<=b)
        if x < -140: s.part = '3.tone Aft tiles'
        elif x < -55: s.part = '2.pitch Lower tiles'
        elif x < 38: s.part = '2.tone Centre tiles'
        elif x < 111: s.part = '2.texture Forward tiles'
        elif x < 210: s.part = '1.tone Bow tiles'
        else: s.part = '1.texture Nose tiles'
        for k in range(16):
            a = .24+k*.091
            y,z = -rad*cos(a), -rad*sin(a)
            s.box((x+(k%2)*3,y,z),(6.42,3.4,7.04),s.rng.choice(['coal','coal','gun']),0)
    s.group = 'Payload'
    for j in range(12):
        s.part = '1.perform Crew windows' if j<7 else '1.echo Pilot windows'
        x = 96+j*10
        y = -79+max(0,j-4)*.6
        s.box((x,y,7),(8,4,12),'gun',1.4)
        s.box((x,y-2,7),(6.4,2,9),'glass' if j%3 else 'deck',.8)
    s.part = '2.lfo Longitudinal rails'
    for z in (31,34): s.pipe([(-218,-74,z),(112,-74,z),(170,-71,z)],1.23)
    s.part = '2.garden Work lights'
    for x in (-101,35):
        s.box((x,-80,16),(10,3,4),'slate')
        s.windows(x-4,-82,16,3,3,1,1)
    s.part = '2.perform Registry'
    s.text((32,-81,0),'S S B    /    03',17,'coal')
    for x in (-183,243):
        for sign in (-1,1):
            if x > 0:
                s.part = '1.lfo Upper canard' if sign>0 else '1.garden Lower canard'
            else:
                s.part = '3.lfo Dorsal fin' if sign>0 else '3.garden Ventral fin'
            fin(s,12,[(sign*56,x,112,11),(sign*82,x-7,99,10),(sign*133,x-21,58,6),
                      (sign*138,x-23,49,5)],['slate','gun','coal'])
            s.pipe([(x+50,8,sign*68),(x+6,8,sign*135)],1.3,'hull')
    s.both_sides = False
    s.group = 'Vacuum drives'
    for z in (-51,0,51):
        s.part = {-51:'3.pitch Lower engines',0:'3.perform Main engines',51:'3.grain Upper engines'}[z]
        s.nozzle((-306,-30,z),25,'steel','argon')
        s.nozzle((-297,27,z),20,'gun','argon',False)
    s.part = '3.fx'
    for i in range(3):
        s.lathe((-223-i*12,0,0),[(-4,70-i*4),(0,70-i*4)],'gun' if i else 'steel',caps=False)
    s.both_sides = True
    s.part = '3.echo Service bay'
    s.panels(-176,-78,1,69,30,11,3)
    s.part = '3.texture Feed pipes'
    for j in range(8):
        z = -21+j*6
        s.pipe([(-262,-45,z),(-219,-66,z),(-210,-80,z),(-154,-80,z)],1.21,'copper' if j%3 else 'steel')
    for i,x in enumerate((215,12,-178)):
        s.part = ('1.fx','2.fx','3.echo')[i]
        s.lamp(i,0,(x,-10,73 if i==0 else 80),'port')
        s.lamp(i,1,(x,-78,5),'deck')
        s.lamp(i,2,(x,-49,-63),'argon')


FLEET = {
    1950: saucer, 1960: dreamboat, 1970: hauler, 1980: night_shift, 1990: hyper,
    2000: aqua, 2010: liner, 2020: nomad, 2030: orbiter,
}


def fittings(s, year):
    """Small scale cues to retain some structure at medium distance."""
    s.both_sides = year != 1950
    s.group = 'Promenade lights'
    def arcade(x,y,z,n,step,angle=0):
        for k in range(n):
            xx, zz = x+k*step, z+k*angle
            s.box((xx,y,zz),(step*.95,6,4.3),'gun',.3)
            m = s.rng.choice(['glass','deck','deck','white','glass'])
            s.box((xx,y-3.1,zz),(step*.55,.6,1.66),m,0)
    if year == 1950:
        s.part = '1.grain'
        for j in range(100):
            t = tau*j/100
            s.lathe((146*cos(t),146*sin(t),64),[(-4,2.8),(3,2.8)],'deck' if j%3 else 'gun','Z',8)
        s.part = '1.pitch'
        for z,r in [(68,139),(74,127),(82,111)]:
            s.lathe((0,0,z),[(0,r),(1.5,r)],'gold','Z',128,caps=False)
        s.part = '2.fx'
        for j in range(20):
            a = tau*j/20
            s.part = '1.lfo' if cos(a)>.25 else '2.fx'
            s.lathe((188*cos(a),188*sin(a),43),[(0,8),(9,7),(12,4)],'copper','Z')
    if year in (1960,2000):
        s.part = '2.perform' if year==1960 else '2.lfo'
        x, y, z, r = (-6,-132,1,54) if year==1960 else (0,-139,0,43)
        for i in range(68):
            a = tau*i/68
            s.box((x+r*cos(a),y,z+r*sin(a)),(5,2,.88),'deck' if i%4==0 else 'gold',.19,a)
        if year == 1960:
            s.part = '3.garden Aft gallery'
            arcade(-159,-74,43,15,4)
            s.part = '2.fx'
            arcade(-56,-66,64,17,5,.32)
            s.part = '1.tone Gold piping'
            s.pipe([(-223,-69,-42),(-185,-85,-39),(-133,-85,-36),(-72,-89,-47)],1.2,'gold')
        else:
            for x in (-141,139):
                s.part = '2.pitch Aft vents' if x<0 else '1.lfo Bow vents'
                s.panels(x,-58,53,74,9,15,1)
                for z in (-47,47): arcade(x-43,-61,z,21,4)
    if year == 1990:
        s.part = '2.garden Intake lights'
        arcade(-175,-111,31,34,4)
        s.part = '1.texture Promenade'
        arcade(33,-70,21,26,4,-.11)
        s.part = '3.garden Aft vents'
        s.panels(-197,-74,51,63,12,11,2)
        s.part = '2.echo Coolant rails'
        for k in range(4):
            s.pipe([(-235,-66,42+k*2),(-169,-81,46+k*2),(-124,-82,39+k*2)],.69,'chrome')
    if year == 2010:
        for dz in (0,10):
            s.part = '3.echo'
            arcade(-201,-55,44+dz,25,4)
            s.part = '2.echo'
            arcade(-86,-63,42+dz,52,4)
        s.part = '2.fx'
        s.text((34,-71.5,-23),'L O N G    S H A D O W',6,'gold')
        s.part = '3.tone Keel pipes'
        for j in range(4):
            s.pipe([(-218,-62,-33-j*3),(-160,-68,-34-j*3),(-100,-68,-34-j*3)],.76,'gold')
    if year == 2020:
        s.part = '2.grain'
        arcade(-67,-66,54,33,5,-.27)
        s.part = '3.garden Vent bank'
        s.panels(-213,-80,17,62,19,9,2)
        s.part = '3.tone Canopy spine'
        s.pipe([(-154,-10,53),(-90,-10,98),(-44,-10,115),(14,-10,118),(75,-10,95),(208,-10,47)],1.78,'steel')
        s.part = '1.tone Cooling pipes'
        for j in range(3):
            s.pipe([(44,-74,23+j*3),(87,-69,21+j*3),(204,-48,15+j*3)],1.3,'steel')
