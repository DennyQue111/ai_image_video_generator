import asyncio, os, sys
from pathlib import Path
from dotenv import load_dotenv
root = Path.cwd()
load_dotenv(root / 'backend' / '.env')
sys.path.insert(0,str(root / 'backend'))
from services.auth_store import REQUEST_USER, _connect
from routes.media import upload_model
from routes.projects import SaveProjectRequest, save_project, load_project
from fastapi import UploadFile
async def main():
 with _connect() as db:
  row=db.execute('SELECT id, username, role FROM users WHERE lower(username)=?',('dennyque',)).fetchone()
 if not row: raise RuntimeError('target account not found')
 user=dict(row); token=REQUEST_USER.set(user)
 try:
  with (root/'artifacts/c07/robot.glb').open('rb') as f:
   result=await upload_model(UploadFile(filename='C07_robot.glb',file=f))
  url=result['url']
  ground={'id':'ground','kind':'ground','name':'地面','position':[0,0,0],'rotation':[0,0,0],'scale':[1,1,1],'color':'#626b69'}
  robot={'id':'robot','kind':'model','name':'C07 维护机器人','url':url,'position':[0,0,0],'rotation':[0,0,0],'scale':[1,1,1],'lockAspect':True}
  stage={'coordinateSystem':'dcc-z-up','objects':[ground,robot],'selectedObjectId':'robot','camera':{'position':[3.2,4.5,2.6],'target':[0,0,1]},'views':[]}
  node={'id':'director_c07','type':'directorStageNode','position':{'x':120,'y':100},'dragHandle':'.director-stage-drag-handle','style':{'width':900,'height':580},'data':{'width':900,'height':580,'mediaType':'director-stage','stage':stage}}
  name='C07 维护机器人预演'
  try:
   await load_project(name,user=user)
  except Exception as e:
   if getattr(e,'status_code',None)!=404: raise
  else: raise RuntimeError('project already exists; refusing to overwrite')
  print(await save_project(SaveProjectRequest(name=name,nodes=[node],edges=[]),user=user))
  print('model URL:',url)
  print('verified objects:',len((await load_project(name,user=user))['project']['nodes'][0]['data']['stage']['objects']))
 finally: REQUEST_USER.reset(token)
asyncio.run(main())
