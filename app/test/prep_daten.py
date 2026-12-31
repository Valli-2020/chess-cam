"""Erzeugt aus daten/fotos die Zwischendateien in real/, die n1.js und plate2.js brauchen (nicht im Archiv, weil groß)."""
import os
from PIL import Image
D=os.path.dirname(os.path.abspath(__file__));F=os.path.join(D,'../../daten/fotos/');R=os.path.join(D,'real/')
for n in('weit','normal','normal2','blitz'):
    for k in('start','leer'):
        q=F+(f'{n}_{k}.jpg' if os.path.exists(F+f'{n}_{k}.jpg') else 'normal_leer.jpg')   # normal2 nutzt dasselbe leere Brett
        im=Image.open(q).convert('RGBA');im.save(R+f'{n}_{k}.png',compress_level=1);open(R+f'{n}_{k}_voll.rgba','wb').write(im.resize((720,960),Image.LANCZOS).tobytes())
print('real/ ist bereit')
