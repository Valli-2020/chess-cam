import sys
from PIL import Image, ImageOps
import numpy as np
im=ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB');W,H=im.size
print(W,H)
s=W/1659
# playing-field corners TL,TR,BR,BL in 1659-wide coordinates
src=np.array([(447,527),(1427,583),(1470,1573),(380,1555)],float)*s
N=800;dst=[(0,0),(N,0),(N,N),(0,N)]
A=[];b=[]
for (x,y),(u,v) in zip(dst,src):
    A+=[[x,y,1,0,0,0,-u*x,-u*y],[0,0,0,x,y,1,-v*x,-v*y]];b+=[u,v]
c=np.linalg.solve(np.array(A,float),np.array(b,float))
w=im.transform((N,N),Image.PERSPECTIVE,c,Image.BICUBIC);w.save('warp.png')
a=np.asarray(w).astype(float)
for r in range(8):
    print(' '.join('%3d/%2d'%(a[r*100+25:r*100+75,k*100+25:k*100+75].mean(),a[r*100+25:r*100+75,k*100+25:k*100+75].mean(2).std()) for k in range(8)))
