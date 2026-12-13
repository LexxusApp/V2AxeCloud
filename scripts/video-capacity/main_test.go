package main
import "testing"
func TestRTPCountReorderingDuplicateWrapAndLoss(t *testing.T){
 c:=&trackCounter{}
 for _,s:=range []uint16{65533,65535,65534,0,0,2}{c.add(s,100)}
 got:=c.snapshot()
 if got["expectedPackets"].(int64)!=6 || got["receivedUnique"].(int64)!=5 || got["missingPackets"].(int64)!=1 {t.Fatalf("bad sequence accounting: %v",got)}
 c.add(1,100);if c.snapshot()["missingPackets"].(int64)!=0{t.Fatal("late retransmission was not recovered")}
}
func TestEveryClientReceivesAllOtherAudioAndSixVideos(t *testing.T){
 for i:=0;i<50;i++ {c:=&client{id:i,videoSlots:6,videoCount:50,audioCount:50};a,v:=expected(c);if a!=49||v!=6 {t.Fatal(a,v)};for page:=0;page<10;page++{c.page.Store(int64(page));selected:=0;for j:=0;j<50;j++{if c.wantVideo(j){if i==j{t.Fatal("self subscription")};selected++}};if selected!=6{t.Fatal(selected)}}}
}
