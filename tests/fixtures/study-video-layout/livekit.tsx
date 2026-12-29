import React,{useMemo,useState} from 'react';import {Track,ConnectionState} from 'livekit-client';
const count=Number(new URLSearchParams(location.search).get('people')||1),share=new URLSearchParams(location.search).has('screen');
const testSubscriptions = new URLSearchParams(location.search).has('subscriptions');
const people=Array.from({length:count},(_,i)=>({identity:'person-'+i,name:'Participante '+(i+1),isLocal:i===0,isMicrophoneEnabled:false}));
const room={disconnect:async()=>{}};
const subscriptionCalls: {source: Track.Source; identity: string; desired: boolean}[] = [];
Object.assign(window, {subscriptionCalls});
function remoteTrack(participant: typeof people[number], source: Track.Source, kind: Track.Kind) {
  const publication = {
    kind,
    isMuted: false,
    isDesired: false,
    setSubscribed(desired: boolean) {
      publication.isDesired = desired;
      subscriptionCalls.push({source, identity: participant.identity, desired});
    },
  };
  return {source, participant, publication};
}
export function LiveKitRoom({children,...props}){return <div className={props.className} data-auto-subscribe={String(props.connectOptions?.autoSubscribe)}>{children}</div>}
export const RoomAudioRenderer=()=>null;
export function VideoTrack(){return <video/>}
export const useConnectionState=()=>ConnectionState.Connected;
export const useRoomContext=()=>room;
export const useParticipants=()=>people;
export const useSpeakingParticipants=()=>[];
export const useStartAudio=()=>({canPlayAudio:!new URLSearchParams(location.search).has('unlock'),mergedProps:{}});
export const useLocalParticipant=()=>({isMicrophoneEnabled:false,isScreenShareEnabled:share,isCameraEnabled:false,localParticipant:{setMicrophoneEnabled:async()=>{},setCameraEnabled:async()=>{},setScreenShareEnabled:async()=>{}}});
export function useTracks(sources){
  return useMemo(() => {
    const cameras = people.map(participant => testSubscriptions && !participant.isLocal
      ? remoteTrack(participant, Track.Source.Camera, Track.Kind.Video)
      : {source: Track.Source.Camera, participant});
    const microphoneTracks = testSubscriptions
      ? people.slice(1).map(participant => remoteTrack(participant, Track.Source.Microphone, Track.Kind.Audio))
      : [];
    const presenter = people.at(-1)!;
    const presentationTracks = share
      ? testSubscriptions
        ? [
            remoteTrack(presenter, Track.Source.ScreenShare, Track.Kind.Video),
            remoteTrack(presenter, Track.Source.ScreenShareAudio, Track.Kind.Audio),
          ]
        : [{source: Track.Source.ScreenShare, participant: people[0], publication: {isMuted: false}}]
      : [];
    return [...cameras, ...microphoneTracks, ...presentationTracks]
      .filter(track => sources.some(({source}) => source === track.source));
  }, []);
}
export function useChat(){return {chatMessages:Array.from({length:30},(_,i)=>({id:String(i),timestamp:Date.now(),from:{name:'Membro'},message:'Mensagem de estudo '+i})),send:async()=>{},isSending:false}}
