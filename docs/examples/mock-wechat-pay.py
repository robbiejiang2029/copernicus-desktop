#!/usr/bin/env python3
"""微信 Native 扫码本地 mock：零网络、假密钥，只验我方状态流转。"""
orders={}; events=set(); subs={}
def create(user,plan,amount_fen,key):
    for o in orders.values():
        if o['user']==user and o['key']==key: return o
    o={'id':f'ord_{len(orders)+1}','user':user,'plan':plan,'amount':amount_fen,'key':key,'status':'PENDING','qr':'weixin://wxpay/bizpayurl?pr=MOCK_PLACEHOLDER'}
    orders[o['id']]=o; return o
def notify(order_id,event_id,paid_fen,expired=False):
    if event_id in events: return 'duplicate_ok'
    events.add(event_id); o=orders[order_id]
    if paid_fen!=o['amount']: return 'amount_mismatch_rejected'
    if expired or o['status']=='EXPIRED': o['status']='PAID_LATE'; return 'paid_late_no_entitle'
    if o['status']!='PENDING': return 'already_handled'
    o['status']='PAID'; subs[o['user']]={'plan':o['plan'],'entitled':True}; return 'paid_entitled'
def main():
    o=create('u1','personal_yearly',19900,'k1')
    assert create('u1','personal_yearly',19900,'k1')['id']==o['id'], '建单幂等'
    assert o['qr'].startswith('weixin://'), '二维码内容形态'
    assert notify(o['id'],'evt1',19900)=='paid_entitled'
    assert notify(o['id'],'evt1',19900)=='duplicate_ok', '回调幂等'
    assert subs['u1']['entitled']
    o2=create('u2','personal_yearly',19900,'k2')
    assert notify(o2['id'],'evt2',100)=='amount_mismatch_rejected'
    o3=create('u3','personal_yearly',19900,'k3'); o3['status']='EXPIRED'
    assert notify(o3['id'],'evt3',19900)=='paid_late_no_entitle'
    assert 'u3' not in subs
    print('mock-wechat-pay: 7 assertions passed (local only, no real WeChat Pay)')
if __name__=='__main__': main()
