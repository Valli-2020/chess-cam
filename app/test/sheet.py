import sys
from PIL import Image
im=[Image.open(n+'.png').convert('RGB') for n in sys.argv[2:]];im=[i.resize((i.width*900//i.height,900)) for i in im]
s=Image.new('RGB',(sum(i.width+8 for i in im),900),'white');x=0
for i in im:s.paste(i,(x,0));x+=i.width+8
s.save(sys.argv[1])
